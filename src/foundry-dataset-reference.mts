export const maxDatasetInputs = 16;
export type DatasetSqlReference = { identifier: string; branch?: string; version?: string };

const datasetRid = /^ri\.foundry\.[a-zA-Z0-9_-]*\.dataset\.[a-zA-Z0-9_-]+$/;
const transactionRid = /^ri\.foundry\.[a-zA-Z0-9_-]*\.transaction\.[a-zA-Z0-9_-]+$/;

export function isDatasetRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && datasetRid.test(value);
}

export function isDatasetTransactionRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && transactionRid.test(value);
}

export const looksLikeDatasetResourceId = /^(?:ri\.|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$)/i;

export function isDatasetBranch(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value);
}

export function isDatasetPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && value.length <= 2048
    && !/[\x00-\x1f\x7f]/.test(value) && value.slice(1).split('/').every(part => part && part !== '.' && part !== '..');
}

export function isDatasetFilePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 2048
    && value.isWellFormed() && !/[\\\x00-\x1f\x7f]/.test(value)
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

export function datasetSqlTableKey(reference: DatasetSqlReference): string {
  // The planner lowercases table-map keys. Hex preserves case-sensitive paths and branches.
  return 'dataset:' + Buffer.from(JSON.stringify([reference.identifier, reference.branch, reference.version])).toString('hex');
}

export function datasetSqlReferences(ast: object): DatasetSqlReference[] {
  const found = new Map<string, DatasetSqlReference>();
  const pending = [ast];
  while (pending.length) {
    const node = pending.pop() as { dataset?: DatasetSqlReference };
    if (node.dataset) found.set(datasetSqlTableKey(node.dataset), node.dataset);
    for (const value of Object.values(node)) if (value && typeof value === 'object') pending.push(value);
  }
  return [...found.values()];
}
