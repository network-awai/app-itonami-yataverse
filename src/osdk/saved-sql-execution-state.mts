export const savedSqlRetentionMs = 60 * 60 * 1000;

export type SavedSqlDatasetInput = {
  rid: string;
  branch: string;
  version?: string;
  source?: 'csv' | 'parquet' | 'avro';
  binding: string;
};
export type SavedSqlScope = {
  basisCid: string;
  accessViewRevision?: string;
  accessViewBranch?: string;
  datasetInputs?: SavedSqlDatasetInput[];
};
export type SavedSqlExecutionOutcome =
  | { type: 'succeeded' }
  | { type: 'canceled' }
  | { type: 'failed'; errorMessage: string };
export type SavedSqlExecution = {
  scope: SavedSqlScope;
  outcome: { type: 'running' } | SavedSqlExecutionOutcome;
};
