import { StoreError } from './store.mts';

export const executionRunMs = 25_000;
export const executionRetentionMs = 5 * 60_000;
export const maximumExecutionResultBytes = 512 * 1024;
export const maximumRunningExecutions = 64;

export type FunctionExecutionIdentity = { functionRid: string; functionVersion: string };
export type FunctionExecutionOutcome =
  | { type: 'succeeded'; value: unknown }
  | { type: 'failed'; status: number; errorCode: string; errorName: string; parameters: Record<string, unknown> };
export type FunctionExecutionStatus = { type: 'running' } | FunctionExecutionOutcome;

type SubmittedExecution = { type: 'submitted'; executionId: string };
export interface FunctionExecutionRegistry {
  submit(owner: string, identity: FunctionExecutionIdentity, execute: (signal: AbortSignal) => Promise<unknown>,
    waitUntil?: (task: Promise<void>) => void): SubmittedExecution | Promise<SubmittedExecution>;
  result(id: string, owner: string, timeoutMs: number, functionRids?: readonly string[]): Promise<{ type: 'running' } | { type: 'succeeded'; value: unknown }>;
  cancel(id: string, owner: string, functionRids?: readonly string[]): { id: string } | Promise<{ id: string }>;
}

export function executionNotFound(id: string) {
  return new StoreError(404, 'NOT_FOUND', 'ExecutionNotFound', { executionId: id });
}

export function executionUnavailable() {
  return new StoreError(503, 'UNAVAILABLE', 'FunctionExecutionUnavailable');
}

export function functionExecutionFailure(error: StoreError): FunctionExecutionOutcome {
  return { type: 'failed', status: error.status, errorCode: error.errorCode, errorName: error.errorName, parameters: error.parameters };
}

export function canceledExecution(identity: FunctionExecutionIdentity): FunctionExecutionOutcome {
  return functionExecutionFailure(new StoreError(400, 'INVALID_ARGUMENT', 'AsyncQueryCanceled', identity));
}

export function timedOutExecution(identity: FunctionExecutionIdentity): FunctionExecutionOutcome {
  return functionExecutionFailure(new StoreError(400, 'INVALID_ARGUMENT', 'AsyncQueryTimeExceededLimit', identity));
}

export function exposeExecutionResult(outcome: FunctionExecutionStatus) {
  if (outcome.type === 'failed') {
    throw new StoreError(outcome.status, outcome.errorCode, outcome.errorName, outcome.parameters);
  }
  return outcome;
}

export async function functionExecutionOutcome(
  identity: FunctionExecutionIdentity, execute: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal,
): Promise<FunctionExecutionOutcome> {
  try {
    const value = await execute(signal);
    const wire = JSON.stringify(value ?? null);
    if (wire === undefined || new TextEncoder().encode(wire).byteLength > maximumExecutionResultBytes) {
      throw new StoreError(408, 'TIMEOUT', 'AsyncQueryMemoryExceededLimit', identity);
    }
    return { type: 'succeeded', value: JSON.parse(wire) };
  } catch (failure) {
    const error = failure instanceof StoreError && failure.errorName !== 'QueryRuntimeError' ? failure
      : new StoreError(400, 'INVALID_ARGUMENT', 'AsyncQueryRuntimeError',
        { ...identity, message: 'Function execution failed', stacktrace: '', parameters: {} });
    return functionExecutionFailure(error);
  }
}
