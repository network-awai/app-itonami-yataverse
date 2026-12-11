export const savedSqlRetentionMs = 60 * 60 * 1000;

export type SavedSqlScope = {
  basisCid: string;
  accessViewRevision?: string;
  accessViewBranch?: string;
};
export type SavedSqlExecutionOutcome =
  | { type: 'succeeded' }
  | { type: 'canceled' }
  | { type: 'failed'; errorMessage: string };
export type SavedSqlExecution = {
  scope: SavedSqlScope;
  outcome: { type: 'running' } | SavedSqlExecutionOutcome;
};
