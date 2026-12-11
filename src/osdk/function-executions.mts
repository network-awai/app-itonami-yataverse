import { StoreError } from './store.mts';
import { requireStreamingQueryPreview } from './streaming-query.mts';

const executionRoute = /^\/api\/v2\/functions\/executions\/([A-Za-z0-9_.-]+)\/(getResult|cancel)$/;
const previewFields = new Set(['preview', 'sdkPackageRid', 'sdkVersion']);
const maximumEntries = 64;
const maximumResultBytes = 512 * 1024;
const retentionMs = 5 * 60_000;
const maximumRunMs = 25_000;
const stateCheckMs = 50;
const maximumPollSeconds = 280;

type Identity = { functionRid: string; functionVersion: string };
type Outcome = { type: 'running' } | { type: 'succeeded'; value: unknown } | { type: 'failed'; error: StoreError };
type Job = {
  owner: string;
  identity: Identity;
  outcome: Outcome;
  expiresAt?: number;
};

export function functionExecutionRoute(path: string) {
  const match = executionRoute.exec(path);
  return match && { id: match[1], cancel: match[2] === 'cancel' };
}

export function requireFunctionExecutionPreview(url: URL) {
  requireStreamingQueryPreview(url, previewFields);
}

export function parseFunctionResultTimeout(body: unknown): number {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'timeout' && key !== 'branch')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGetResultExecutionRequest');
  }
  const { timeout = 0, branch } = body as { timeout?: number; branch?: unknown };
  if (branch !== undefined && (typeof branch !== 'string' || !branch.trim())) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGetResultExecutionRequest', { field: 'branch' });
  }
  if (!Number.isSafeInteger(timeout) || timeout < 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGetResultExecutionRequest', { field: 'timeout' });
  }
  return Math.min(timeout, maximumPollSeconds) * 1_000;
}

function executionError(name: string, identity: Identity) {
  return new StoreError(400, 'INVALID_ARGUMENT', name, identity);
}

/** Bounded execution state within one loopback process or one Worker isolate. */
export function createFunctionExecutions() {
  const jobs = new Map<string, Job>();

  function finish(job: Job, outcome: Outcome) {
    if (job.outcome.type !== 'running') return;
    job.outcome = outcome;
    job.expiresAt = Date.now() + retentionMs;
  }

  function sweep() {
    for (const [id, job] of jobs) {
      if (job.expiresAt !== undefined && job.expiresAt <= Date.now()) jobs.delete(id);
    }
  }

  function get(id: string, owner: string) {
    sweep();
    const job = jobs.get(id);
    if (!job || job.owner !== owner) throw new StoreError(404, 'NOT_FOUND', 'ExecutionNotFound', { executionId: id });
    return job;
  }

  function cancel(job: Job) {
    if (job.outcome.type !== 'running') return;
    finish(job, { type: 'failed', error: executionError('AsyncQueryCanceled', job.identity) });
  }

  return {
    submit(owner: string, identity: Identity, execute: (signal: AbortSignal) => Promise<unknown>,
      waitUntil?: (task: Promise<void>) => void) {
      sweep();
      if (jobs.size >= maximumEntries) {
        const finished = [...jobs].find(([, job]) => job.outcome.type !== 'running');
        if (!finished) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'FunctionExecutionCapacityExceeded');
        jobs.delete(finished[0]);
      }
      const id = crypto.randomUUID();
      const job: Job = { owner, identity, outcome: { type: 'running' } };
      jobs.set(id, job);

      const run = async () => {
        const abort = new AbortController();
        let timer: ReturnType<typeof setInterval> | undefined;
        try {
          const stopAt = Date.now() + maximumRunMs;
          const stopped = new Promise<never>((_, reject) => {
            // A Worker must signal cancellation in the invocation that owns the Function's I/O.
            timer = setInterval(() => {
              if (job.outcome.type === 'running' && Date.now() < stopAt) return;
              reject(executionError('AsyncQueryTimeExceededLimit', identity));
              abort.abort();
            }, stateCheckMs);
          });
          const value = await Promise.race([stopped, execute(abort.signal)]);
          if (job.outcome.type !== 'running') return;
          const wire = JSON.stringify(value ?? null);
          if (wire === undefined || new TextEncoder().encode(wire).byteLength > maximumResultBytes) {
            throw new StoreError(408, 'TIMEOUT', 'AsyncQueryMemoryExceededLimit', identity);
          }
          finish(job, { type: 'succeeded', value: JSON.parse(wire) });
        } catch (failure) {
          const error = failure instanceof StoreError && failure.errorName !== 'QueryRuntimeError' ? failure
            : new StoreError(400, 'INVALID_ARGUMENT', 'AsyncQueryRuntimeError',
              { ...identity, message: 'Function execution failed', stacktrace: '', parameters: {} });
          finish(job, { type: 'failed', error });
        } finally {
          clearInterval(timer);
        }
      };
      const task = run();
      waitUntil?.(task);
      return { type: 'submitted', executionId: id } as const;
    },
    async result(id: string, owner: string, timeoutMs: number) {
      const job = get(id, owner);
      const deadline = Date.now() + timeoutMs;
      while (job.outcome.type === 'running' && Date.now() < deadline) {
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(stateCheckMs, deadline - Date.now())));
      }
      if (job.outcome.type === 'failed') throw job.outcome.error;
      return job.outcome;
    },
    cancel(id: string, owner: string) {
      cancel(get(id, owner));
      return { id };
    },
    close() {
      for (const job of jobs.values()) cancel(job);
      jobs.clear();
    },
  };
}
