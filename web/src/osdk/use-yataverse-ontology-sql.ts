import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildAllowlistedSelectQuery,
  type AllowlistedSelectSpec,
  type YataverseOntologySqlAdapter,
  type YataverseSqlEndpoint,
  type YataverseSqlQueryRequest,
  type YataverseSqlQueryResult,
} from './yataverse-ontology-sql.js';

export type YataverseSqlStatus = 'idle' | 'running' | 'success' | 'error';

export interface UseYataverseOntologySqlState {
  readonly status: YataverseSqlStatus;
  readonly result: YataverseSqlQueryResult | null;
  readonly error: string | null;
  readonly elapsedMs: number | null;
  readonly activeEndpoint: YataverseSqlEndpoint | null;
  runQuery: (request: YataverseSqlQueryRequest) => Promise<YataverseSqlQueryResult | null>;
  runAllowlistedQuery: (
    spec: AllowlistedSelectSpec,
    options: { endpoint: YataverseSqlEndpoint; basisCid?: string; packCid?: string; packCids?: readonly string[] },
  ) => Promise<YataverseSqlQueryResult | null>;
  reset: () => void;
}

export function useYataverseOntologySql(adapter: YataverseOntologySqlAdapter): UseYataverseOntologySqlState {
  const [status, setStatus] = useState<YataverseSqlStatus>('idle');
  const [result, setResult] = useState<YataverseSqlQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [activeEndpoint, setActiveEndpoint] = useState<YataverseSqlEndpoint | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  const runQuery = useCallback(
    async (request: YataverseSqlQueryRequest): Promise<YataverseSqlQueryResult | null> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setStatus('running');
      setError(null);
      setActiveEndpoint(request.endpoint);
      const startedAt = performance.now();
      try {
        const res = await adapter.execute({ ...request, signal: controller.signal });
        if (controller.signal.aborted) return null;
        setElapsedMs(Math.round(performance.now() - startedAt));
        setResult(res);
        setStatus('success');
        return res;
      } catch (err) {
        if (controller.signal.aborted) return null;
        setElapsedMs(Math.round(performance.now() - startedAt));
        setError(err instanceof Error ? err.message : String(err));
        setResult(null);
        setStatus('error');
        return null;
      }
    },
    [adapter],
  );

  const runAllowlistedQuery = useCallback(
    async (
      spec: AllowlistedSelectSpec,
      options: { endpoint: YataverseSqlEndpoint; basisCid?: string; packCid?: string; packCids?: readonly string[] },
    ): Promise<YataverseSqlQueryResult | null> => {
      try {
        const built = buildAllowlistedSelectQuery(spec);
        const query =
          options.endpoint === 'ontologySql'
            ? built.literalSql
            : options.endpoint === 'snapshotV2Sql'
              ? built.parameterizedV2Sql
              : built.parameterizedSql;
        return await runQuery({
          endpoint: options.endpoint,
          query,
          basisCid: options.basisCid,
          packCid: options.packCid,
          packCids: options.packCids,
          parameters: options.endpoint === 'executeOntology' ? built.foundryParameters : undefined,
          v2Params: options.endpoint === 'snapshotV2Sql' ? built.v2Params : undefined,
          rowLimit: built.limit,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setResult(null);
        setStatus('error');
        setActiveEndpoint(options.endpoint);
        return null;
      }
    },
    [runQuery],
  );

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    setStatus('idle');
    setResult(null);
    setError(null);
    setElapsedMs(null);
    setActiveEndpoint(null);
  }, []);

  return {
    status,
    result,
    error,
    elapsedMs,
    activeEndpoint,
    runQuery,
    runAllowlistedQuery,
    reset,
  };
}
