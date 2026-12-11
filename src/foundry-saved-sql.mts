import { ARROW_IPC_MIME, encodeArrowIpcStream } from './ontology-flight-sql.mts';
import { SqlError } from './ontology-sql.mts';
import type { SqlArrowType } from './ontology-sql-types.mts';

export const SAVED_SQL_READ_SCOPE = 'api:sql-queries-read';

export type SavedSqlFormat = 'ARROW' | 'CSV';
type SavedSqlResult = {
  columns: string[];
  columnTypes?: Map<string, SqlArrowType>;
  rows: Record<string, unknown>[];
};

export function savedSqlFormat(value: unknown): SavedSqlFormat | undefined {
  if (value === undefined || value === 'ARROW') return 'ARROW';
  if (value === 'CSV') return 'CSV';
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
