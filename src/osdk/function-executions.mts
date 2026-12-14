import { StoreError } from './store.mts';
import {
  canceledExecution, executionNotFound, executionRetentionMs, executionRunMs, exposeExecutionResult,
  functionExecutionOutcome, maximumRunningExecutions, timedOutExecution,
  type FunctionExecutionIdentity, type FunctionExecutionStatus,
} from './function-execution-state.mts';
import { requireStreamingQueryPreview } from './streaming-query.mts';

const executionRoute = /^\/api\/v2\/functions\/executions\/([A-Za-z0-9_.-]+)\/(getResult|cancel)$/;
const previewFields = new Set(['preview', 'sdkPackageRid', 'sdkVersion']);
const stateCheckMs = 50;
const maximumPollSeconds = 280;

type Job = {
  owner: string;
  identity: FunctionExecutionIdentity;
  outcome: FunctionExecutionStatus;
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

/** Bounded execution state within one loopback process or one Worker isolate. */
export function createFunctionExecutions() {
  const jobs = new Map<string, Job>();

  function finish(job: Job, outcome: FunctionExecutionStatus) {
    if (job.outcome.type !== 'running') return;
    job.outcome = outcome;
    job.expiresAt = Date.now() + executionRetentionMs;
  }

  function sweep() {
    for (const [id, job] of jobs) {
      if (job.expiresAt !== undefined && job.expiresAt <= Date.now()) jobs.delete(id);
    }
  }

  function get(id: string, owner: string, functionRids?: readonly string[]) {
    sweep();
    const job = jobs.get(id);
    if (!job || job.owner !== owner || (functionRids && !functionRids.includes(job.identity.functionRid))) throw executionNotFound(id);
    return job;
  }

  function cancel(job: Job) {
    if (job.outcome.type !== 'running') return;
    finish(job, canceledExecution(job.identity));
  }

  return {
    submit(owner: string, identity: FunctionExecutionIdentity, execute: (signal: AbortSignal) => Promise<unknown>,
      waitUntil?: (task: Promise<void>) => void) {
      sweep();
      if (jobs.size >= maximumRunningExecutions) {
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
          const stopAt = Date.now() + executionRunMs;
          const stopped = new Promise<FunctionExecutionStatus>(resolve => {
            // A Worker must signal cancellation in the invocation that owns the Function's I/O.
            timer = setInterval(() => {
              if (job.outcome.type === 'running' && Date.now() < stopAt) return;
              resolve(timedOutExecution(identity));
              abort.abort();
            }, stateCheckMs);
          });
          const outcome = await Promise.race([stopped, functionExecutionOutcome(identity, execute, abort.signal)]);
          finish(job, outcome);
        } finally {
          clearInterval(timer);
        }
      };
      const task = run();
      waitUntil?.(task);
      return { type: 'submitted', executionId: id } as const;
    },
    async result(id: string, owner: string, timeoutMs: number, functionRids?: readonly string[]) {
      const job = get(id, owner, functionRids);
      const deadline = Date.now() + timeoutMs;
      while (job.outcome.type === 'running' && Date.now() < deadline) {
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(stateCheckMs, deadline - Date.now())));
      }
      return exposeExecutionResult(job.outcome);
    },
    cancel(id: string, owner: string, functionRids?: readonly string[]) {
      cancel(get(id, owner, functionRids));
      return { id };
    },
    close() {
      for (const job of jobs.values()) cancel(job);
      jobs.clear();
    },
  };
}
