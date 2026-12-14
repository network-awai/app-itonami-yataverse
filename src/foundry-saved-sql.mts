import { isDatasetBranch } from './foundry-dataset-reference.mts';
import { ARROW_IPC_MIME, encodeArrowIpcStream } from './ontology-flight-sql.mts';
import { SqlError } from './ontology-sql.mts';
import type { SqlArrowType } from './ontology-sql-types.mts';
import { StoreError } from './osdk/store.mts';

export const SAVED_SQL_READ_SCOPE = 'api:sql-queries-read';

export type SavedSqlFormat = 'ARROW' | 'CSV';
export type SavedSqlState = 'running' | 'succeeded' | 'failed' | 'canceled';
type SavedSqlResult = {
  columns: string[];
  columnTypes?: Map<string, SqlArrowType>;
  rows: Record<string, unknown>[];
};

export function savedSqlFormat(value: unknown): SavedSqlFormat | undefined {
  if (value === undefined || value === 'ARROW') return 'ARROW';
  if (value === 'CSV') return 'CSV';
}

export function validateSavedSqlQueryParams(search: URLSearchParams, allowFormat: boolean): void {
  const preview = search.getAll('preview');
  if (preview.length > 1 || (preview.length === 1 && preview[0] !== 'true' && preview[0] !== 'false')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'preview' });
  }
  if (search.has('branch')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'branch' });
  }
  if (search.has('scenarioRid')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
  }
  const format = search.getAll('format');
  if (format.length) {
    if (!allowFormat || format.length > 1 || (format[0] !== 'json' && format[0] !== 'arrow')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'format' });
    }
  }
}

export function validateSavedSqlFallbackBranches(fallbackBranchIds: unknown): void {
  if (fallbackBranchIds === undefined) return;
  if (!Array.isArray(fallbackBranchIds) || !fallbackBranchIds.every(isDatasetBranch)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery');
  }
}

export function savedSqlStatusBody(queryId: string, state: SavedSqlState, errorMessage?: string | null) {
  if (state === 'failed') {
    const message = errorMessage ?? 'SQL query execution failed';
    return {
      queryId,
      type: 'failed' as const,
      errorMessage: message,
      status: { type: 'failed' as const, errorMessage: message },
    };
  }
  return {
    queryId,
    type: state,
    status: { type: state, queryId },
  };
}

export function savedSqlRunningResultsError(): StoreError {
  return new StoreError(400, 'INVALID_ARGUMENT', 'QueryRunning');
}

export function savedSqlCanceledResultsError(): StoreError {
  return new StoreError(400, 'INVALID_ARGUMENT', 'QueryCanceled');
}

export function savedSqlFailedResultsError(errorMessage?: string | null): StoreError {
  return new StoreError(500, 'INTERNAL', 'QueryFailed', {
    errorMessage: errorMessage ?? 'SQL query execution failed',
  });
}

export function validateSavedSqlFormat(format: SavedSqlFormat, result: SavedSqlResult): void {
  if (format !== 'CSV') return;
  for (const type of result.columnTypes?.values() ?? []) {
    if (type === 'Binary' || (typeof type === 'object' && type.kind !== 'Decimal')) {
      throw new SqlError('ColumnTypesNotSupported', 'CSV cannot represent these result column types');
    }
  }
}

function csvField(value: unknown): string {
  if (value == null) return '';
  const text = String(value);
  if (text === '') return '""';
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function serializeSavedSql(format: SavedSqlFormat, result: SavedSqlResult) {
  if (format === 'ARROW') {
    return { bytes: encodeArrowIpcStream(result), contentType: ARROW_IPC_MIME };
  }
  const lines = [result.columns.map(csvField).join(',')];
  for (const row of result.rows) {
    lines.push(result.columns.map(column => csvField(row[column])).join(','));
  }
  return { bytes: new TextEncoder().encode(lines.join('\r\n') + '\r\n'), contentType: 'text/csv; charset=utf-8' };
}
