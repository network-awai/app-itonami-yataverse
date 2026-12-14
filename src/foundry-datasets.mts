import { createHash, randomUUID } from 'node:crypto';
import type { DatasetFieldSchema, DatasetSchema } from '@osdk/foundry.core/v2';
import type { DataframeReader, GetDatasetSchemaResponse } from '@osdk/foundry.datasets';
import { decodeCsvDataset } from './foundry-dataset-csv.mts';
import {
  isDatasetBranch, isDatasetFilePath, isDatasetRid, isDatasetTransactionRid, looksLikeDatasetResourceId,
} from './foundry-dataset-reference.mts';
import {
  DATASET_SCHEMA_BATCH_BODY_LIMIT, DATASET_SCHEMA_BODY_LIMIT, DATASET_SCHEMA_VERSION_PATTERN,
  datasetReferenceUuid, invalidTableRange, invalidTableSelection, parsePutDatasetSchemaRequest,
  parseSchemaBatchRequests, parseTableRowLimit, serializeDatasetTableResponse, transactionTimestampNanos,
} from './foundry-dataset-schema.mts';
import type { DatasetTable } from './foundry-dataset-tables.mts';
import {
  allowedDatasetOpsMethods, DATASET_OPS_BODY_LIMIT, evaluateDatasetJobs, matchDatasetOpsRoute,
  mergeDatasetOpsMetadata, parseDatasetPageSize, parseGetDatasetJobsRequest, requireDatasetPreviewMode,
  selectDatasetHealthCheckReports, selectDatasetHealthChecks, selectDatasetSchedules, selectTransactionBuild,
  selectTransactionJob, validateDatasetOpsMetadata,
  type DatasetOpsMetadata, type DatasetOpsRoute,
} from './foundry-dataset-ops.mts';
import {
  allowedDatasetViewMethods, DATASET_VIEW_BODY_LIMIT, DEFAULT_VIEW_BRANCH, deduplicateViewBackingDatasets,
  matchDatasetViewRoute, parseAddPrimaryKeyRequest, parseBackingDatasetsMutationRequest, parseCreateViewRequest,
  removeViewBackingDatasets, validateViewPrimaryKeyAgainstSchemas,
  type DatasetViewRoute, type FoundryViewBackingDatasetWire, type FoundryViewPrimaryKeyWire, type FoundryViewWire,
} from './foundry-dataset-views.mts';
import { savedSqlFormat } from './foundry-saved-sql.mts';
import { compareCodeUnits, type DatasetFileChange } from './ontology.mts';
import { page } from './osdk/query.mts';
import { StoreError } from './osdk/store.mts';

export const FOUNDRY_DATASETS_PATH = '/api/v2/datasets';
export const DEFAULT_DATASET_BRANCH = 'master';
export const DATASET_TRANSACTION_TYPES = ['APPEND', 'UPDATE', 'SNAPSHOT', 'DELETE'] as const;
export type DatasetTransactionType = (typeof DATASET_TRANSACTION_TYPES)[number];
export type DatasetTransactionStatus = 'OPEN' | 'COMMITTED' | 'ABORTED';

export interface FoundryDatasetWire {
  rid: string;
  name: string;
  parentFolderRid: string;
}

export interface FoundryBranchWire {
  name: string;
  transactionRid?: string;
}

export interface FoundryTransactionWire {
  rid: string;
  transactionType: DatasetTransactionType;
  status: DatasetTransactionStatus;
  createdTime: string;
  closedTime?: string;
}

export interface FoundryFileWire {
  path: string;
  transactionRid: string;
  sizeBytes?: string;
  updatedTime: string;
}

export interface DatasetFileDecoders {
  CSV: (datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[], rowLimit?: number) => DatasetTable | Promise<DatasetTable>;
  PARQUET?: (datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[], rowLimit?: number) => DatasetTable | Promise<DatasetTable>;
  AVRO?: (datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[], rowLimit?: number) => DatasetTable | Promise<DatasetTable>;
}

const folderRidPattern = /^ri\.compass\.[a-zA-Z0-9_-]*\.folder\.[a-zA-Z0-9_-]+$/;

export function isFolderRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && folderRidPattern.test(value);
}

export function isDatasetName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && value.isWellFormed() && !/[/\\\x00-\x1f\x7f]/.test(value)
    && value !== '.' && value !== '..';
}

export function isValidDatasetBranchName(value: unknown): value is string {
  return isDatasetBranch(value) && !looksLikeDatasetResourceId.test(value);
}

export function decodeDatasetPathSegment(segment: string): string {
  try { return decodeURIComponent(segment); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPathParameter'); }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseCreateDatasetRequest(body: unknown): { name: string; parentFolderRid: string } {
  if (!isPlainObject(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  const { name, parentFolderRid, ...unknown } = body;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['name, parentFolderRid'],
      providedParameters: Object.keys(body),
    });
  }
  if (!isFolderRid(parentFolderRid)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFolderRid',
      typeof parentFolderRid === 'string' ? { folderRid: parentFolderRid.slice(0, 128) } : {});
  }
  if (!isDatasetName(name)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDatasetName',
      typeof name === 'string' ? { name: name.slice(0, 128) } : {});
  }
  return { name, parentFolderRid };
}

export function parseCreateBranchRequest(body: unknown): { name: string; transactionRid?: string } {
  if (!isPlainObject(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  const { name, transactionRid, ...unknown } = body;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['name, transactionRid?'],
      providedParameters: Object.keys(body),
    });
  }
  if (!isValidDatasetBranchName(name)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', {
      branchName: typeof name === 'string' ? name.slice(0, 128) : undefined,
    });
  }
  if (transactionRid !== undefined && !isDatasetTransactionRid(transactionRid)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['name, transactionRid?'],
      providedParameters: Object.keys(body),
    });
  }
  return transactionRid === undefined ? { name } : { name, transactionRid };
}

export function parseCreateTransactionRequest(datasetRid: string, body: unknown): { transactionType: DatasetTransactionType } {
  if (!isPlainObject(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  const { transactionType: input, ...unknown } = body;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['transactionType'],
      providedParameters: Object.keys(body),
    });
  }
  const transactionType = DATASET_TRANSACTION_TYPES.find(type => input === type);
  if (!transactionType) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionType', {
      datasetRid,
      transactionType: typeof input === 'string' ? input.slice(0, 64) : undefined,
    });
  }
  return { transactionType };
}

export function checkDatasetQueryParams(url: URL, allowed: readonly string[] = []): boolean {
  const names = new Set(['sdkPackageRid', 'sdkVersion', 'preview', ...allowed]);
  for (const [name, value] of url.searchParams) {
    if (!names.has(name) || !value || url.searchParams.getAll(name).length !== 1) return false;
    if (name === 'preview' && value !== 'true' && value !== 'false') return false;
  }
  return true;
}

export function checkDatasetBranchParam(branch: string | null): string | undefined {
  if (branch === null) return undefined;
  if (!isValidDatasetBranchName(branch)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName: branch });
  }
  return branch;
}

const datasetCreateRoute = /^\/api\/v2\/datasets$/;
const datasetSchemaBatchRoute = /^\/api\/v2\/datasets\/getSchemaBatch$/;
const datasetGetRoute = /^\/api\/v2\/datasets\/([^/]+)$/;
const datasetOperationRoute = /^\/api\/v2\/datasets\/([^/]+)\/(getSchema|putSchema|readTable)$/;
const datasetBranchTransactionsRoute = /^\/api\/v2\/datasets\/([^/]+)\/branches\/([^/]+)\/transactions$/;
const datasetBranchesRoute = /^\/api\/v2\/datasets\/([^/]+)\/branches(?:\/([^/]+))?$/;
const datasetTransactionsRoute = /^\/api\/v2\/datasets\/([^/]+)\/transactions(?:\/([^/]+)(?:\/(commit|abort))?)?$/;
const datasetFilesRoute = /^\/api\/v2\/datasets\/([^/]+)\/files(?:\/([^/]+)(?:\/(content|upload))?)?$/;

export type LocalDatasetRoute =
  | DatasetViewRoute
  | DatasetOpsRoute
  | { kind: 'dataset.create' }
  | { kind: 'dataset.schemaBatch' }
  | { kind: 'dataset.get'; dataset: string }
  | { kind: 'dataset.getSchema'; dataset: string }
  | { kind: 'dataset.putSchema'; dataset: string }
  | { kind: 'dataset.readTable'; dataset: string }
  | { kind: 'branch.collection'; dataset: string }
  | { kind: 'branch.item'; dataset: string; branch: string }
  | { kind: 'branch.transactions'; dataset: string; branch: string }
  | { kind: 'transaction.collection'; dataset: string }
  | { kind: 'transaction.get'; dataset: string; transaction: string }
  | { kind: 'transaction.close'; dataset: string; transaction: string; action: 'commit' | 'abort' }
  | { kind: 'file.list'; dataset: string }
  | { kind: 'file.item'; dataset: string; file: string }
  | { kind: 'file.content'; dataset: string; file: string }
  | { kind: 'file.upload'; dataset: string; file: string };

export function matchLocalDatasetRoute(pathname: string): LocalDatasetRoute | undefined {
  if (datasetCreateRoute.test(pathname)) return { kind: 'dataset.create' };
  if (datasetSchemaBatchRoute.test(pathname)) return { kind: 'dataset.schemaBatch' };
  const view = matchDatasetViewRoute(pathname);
  if (view) return view;
  const ops = matchDatasetOpsRoute(pathname);
  if (ops) return ops;
  const branchTxns = datasetBranchTransactionsRoute.exec(pathname);
  if (branchTxns) return { kind: 'branch.transactions', dataset: branchTxns[1], branch: branchTxns[2] };
  const branch = datasetBranchesRoute.exec(pathname);
  if (branch) {
    return branch[2] !== undefined
      ? { kind: 'branch.item', dataset: branch[1], branch: branch[2] }
      : { kind: 'branch.collection', dataset: branch[1] };
  }
  const txn = datasetTransactionsRoute.exec(pathname);
  if (txn) {
    if (txn[3]) return { kind: 'transaction.close', dataset: txn[1], transaction: txn[2], action: txn[3] as 'commit' | 'abort' };
    if (txn[2]) return { kind: 'transaction.get', dataset: txn[1], transaction: txn[2] };
    return { kind: 'transaction.collection', dataset: txn[1] };
  }
  const file = datasetFilesRoute.exec(pathname);
  if (file) {
    if (file[3] === 'content') return { kind: 'file.content', dataset: file[1], file: file[2] };
    if (file[3] === 'upload') return { kind: 'file.upload', dataset: file[1], file: file[2] };
    if (file[2] !== undefined) return { kind: 'file.item', dataset: file[1], file: file[2] };
    return { kind: 'file.list', dataset: file[1] };
  }
  const op = datasetOperationRoute.exec(pathname);
  if (op) {
    if (op[2] === 'getSchema') return { kind: 'dataset.getSchema', dataset: op[1] };
    if (op[2] === 'putSchema') return { kind: 'dataset.putSchema', dataset: op[1] };
    return { kind: 'dataset.readTable', dataset: op[1] };
  }
  const dataset = datasetGetRoute.exec(pathname);
  if (dataset) return { kind: 'dataset.get', dataset: dataset[1] };
  return undefined;
}

export function allowedLocalDatasetMethods(route: LocalDatasetRoute): readonly string[] {
  switch (route.kind) {
    case 'view.create':
    case 'view.get':
    case 'view.addBackingDatasets':
    case 'view.replaceBackingDatasets':
    case 'view.removeBackingDatasets':
    case 'view.addPrimaryKey':
      return allowedDatasetViewMethods(route);
    case 'dataset.getSchedules':
    case 'dataset.jobs':
    case 'transaction.build':
    case 'transaction.job':
    case 'dataset.getHealthChecks':
    case 'dataset.getHealthCheckReports':
      return allowedDatasetOpsMethods(route);
    case 'dataset.create': return ['POST'];
    case 'dataset.schemaBatch': return ['POST'];
    case 'dataset.get': return ['GET'];
    case 'dataset.getSchema': return ['GET'];
    case 'dataset.putSchema': return ['PUT'];
    case 'dataset.readTable': return ['GET'];
    case 'branch.collection': return ['GET', 'POST'];
    case 'branch.item': return ['GET', 'DELETE'];
    case 'branch.transactions': return ['GET'];
    case 'transaction.collection': return ['GET', 'POST'];
    case 'transaction.get': return ['GET'];
    case 'transaction.close': return ['POST'];
    case 'file.list': return ['GET'];
    case 'file.item': return ['GET', 'DELETE'];
    case 'file.content': return ['GET'];
    case 'file.upload': return ['POST'];
  }
}

export function localDatasetJsonBodyLimit(route: LocalDatasetRoute): number {
  switch (route.kind) {
    case 'dataset.schemaBatch': return DATASET_SCHEMA_BATCH_BODY_LIMIT;
    case 'dataset.putSchema': return DATASET_SCHEMA_BODY_LIMIT;
    case 'dataset.jobs': return DATASET_OPS_BODY_LIMIT;
    case 'view.create':
    case 'view.addBackingDatasets':
    case 'view.replaceBackingDatasets':
    case 'view.removeBackingDatasets':
    case 'view.addPrimaryKey':
      return DATASET_VIEW_BODY_LIMIT;
    default: return 4096;
  }
}

type LocalFileVersion = Extract<DatasetFileChange, { bytes: Uint8Array }> & { transactionRid: string };

interface LocalTransaction {
  rid: string;
  branch: string;
  transactionType: DatasetTransactionType;
  status: DatasetTransactionStatus;
  createdTime: string;
  closedTime?: string;
  parentTransactionRid: string | null;
  changes: DatasetFileChange[];
}

interface LocalBranch {
  name: string;
  headTransactionRid?: string;
}

interface LocalSchemaRegistration {
  versionId: string;
  schema: DatasetSchema;
  dataframeReader: DataframeReader;
  branchName: string;
  endTransactionRid: string;
}

interface LocalSchemaViewHistory {
  latest: string;
  versions: Map<string, LocalSchemaRegistration>;
}

interface LocalViewBranch {
  branch: string;
  backingDatasets: FoundryViewBackingDatasetWire[];
  primaryKey?: FoundryViewPrimaryKeyWire;
}

interface LocalDataset {
  rid: string;
  name: string;
  parentFolderRid: string;
  defaultBranch: string;
  isView?: boolean;
  lastCreatedMs: number;
  branches: Map<string, LocalBranch>;
  transactions: Map<string, LocalTransaction>;
  openByBranch: Map<string, string>;
  schemas: Map<string, LocalSchemaViewHistory>;
  viewBranches: Map<string, LocalViewBranch>;
  ops?: DatasetOpsMetadata;
}

export type LocalDatasetResult =
  | { status: 204; body: null }
  | { status: 200; json: unknown }
  | { status: 200; raw: Uint8Array; contentType: string };

const MAX_LOCAL_DATASET_FILE_BYTES = 8 * 1024 * 1024;
const MAX_LOCAL_DATASETS = 512;

export class LocalFoundryDatasets {
  readonly #datasets = new Map<string, LocalDataset>();
  readonly #nameIndex = new Map<string, string>();
  readonly #decoders: DatasetFileDecoders;

  constructor(decoders: DatasetFileDecoders = { CSV: decodeCsvDataset }) {
    this.#decoders = decoders;
  }

  putOpsMetadata(datasetRid: string, ops: DatasetOpsMetadata): void {
    const dataset = this.#requireDataset(datasetRid);
    const validated = validateDatasetOpsMetadata(ops, dataset.defaultBranch);
    dataset.ops = mergeDatasetOpsMetadata(dataset.ops, validated);
  }

  #requireDataset(datasetRid: string): LocalDataset {
    if (!isDatasetRid(datasetRid)) {
      throw new StoreError(404, 'NOT_FOUND', 'DatasetNotFound', { datasetRid });
    }
    const dataset = this.#datasets.get(datasetRid);
    if (!dataset) throw new StoreError(404, 'NOT_FOUND', 'DatasetNotFound', { datasetRid });
    return dataset;
  }

  #schemaViewKey(branchName: string, endTransactionRid: string): string {
    return createHash('sha256').update(JSON.stringify([branchName, endTransactionRid])).digest('hex');
  }

  #getRegisteredSchema(
    dataset: LocalDataset,
    branchName: string,
    endTransactionRid: string,
    versionId?: string,
  ): LocalSchemaRegistration | undefined {
    if (versionId !== undefined && !DATASET_SCHEMA_VERSION_PATTERN.test(versionId)) return undefined;
    const history = dataset.schemas.get(this.#schemaViewKey(branchName, endTransactionRid));
    if (!history) return undefined;
    const targetVersion = versionId ?? history.latest;
    return history.versions.get(targetVersion);
  }

  #wireSchema(reg: LocalSchemaRegistration): GetDatasetSchemaResponse {
    return {
      branchName: reg.branchName,
      endTransactionRid: reg.endTransactionRid,
      schema: reg.schema,
      versionId: reg.versionId,
    };
  }

  #wireView(dataset: LocalDataset, branchRecord: LocalViewBranch): FoundryViewWire {
    return {
      viewName: dataset.name,
      datasetRid: dataset.rid,
      parentFolderRid: dataset.parentFolderRid,
      branch: branchRecord.branch,
      backingDatasets: branchRecord.backingDatasets.map(item => ({
        datasetRid: item.datasetRid,
        branch: item.branch ?? DEFAULT_VIEW_BRANCH,
        stopPropagatingMarkingIds: [...item.stopPropagatingMarkingIds],
      })),
      ...(branchRecord.primaryKey !== undefined ? { primaryKey: branchRecord.primaryKey } : {}),
    };
  }

  #wireBranch(branch: LocalBranch): FoundryBranchWire {
    return branch.headTransactionRid !== undefined
      ? { name: branch.name, transactionRid: branch.headTransactionRid }
      : { name: branch.name };
  }

  #wireTransaction(txn: LocalTransaction): FoundryTransactionWire {
    return {
      rid: txn.rid,
      transactionType: txn.transactionType,
      status: txn.status,
      createdTime: txn.createdTime,
      ...(txn.closedTime !== undefined ? { closedTime: txn.closedTime } : {}),
    };
  }

  #nextCreatedTime(dataset: LocalDataset): string {
    const now = Date.now();
    const ms = now <= dataset.lastCreatedMs ? dataset.lastCreatedMs + 1 : now;
    dataset.lastCreatedMs = ms;
    return new Date(ms).toISOString();
  }

  #resolveValidatedBackingDatasets(
    entries: readonly FoundryViewBackingDatasetWire[],
    selfViewRid?: string,
  ): FoundryViewBackingDatasetWire[] {
    const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidViewBackingDataset', {});
    const resolved: FoundryViewBackingDatasetWire[] = [];
    for (const entry of entries) {
      if (selfViewRid !== undefined && entry.datasetRid === selfViewRid) throw invalid();
      if (!isDatasetRid(entry.datasetRid)) throw invalid();
      const target = this.#datasets.get(entry.datasetRid);
      if (!target) throw invalid();
      const targetBranch = entry.branch ?? target.defaultBranch;
      if (!target.branches.has(targetBranch)) throw invalid();
      resolved.push({
        datasetRid: target.rid,
        branch: targetBranch,
        stopPropagatingMarkingIds: [...entry.stopPropagatingMarkingIds],
      });
    }
    return resolved;
  }

  #collectBackingSchemas(entries: readonly FoundryViewBackingDatasetWire[]): DatasetSchema[] {
    const schemas: DatasetSchema[] = [];
    for (const entry of entries) {
      const target = this.#datasets.get(entry.datasetRid);
      if (!target) continue;
      const branchName = entry.branch ?? target.defaultBranch;
      const branch = target.branches.get(branchName);
      if (!branch?.headTransactionRid) continue;
      const reg = this.#getRegisteredSchema(target, branchName, branch.headTransactionRid);
      if (reg) schemas.push(reg.schema);
    }
    return schemas;
  }

  #lineage(dataset: LocalDataset, endRid: string): LocalTransaction[] {
    const chain: LocalTransaction[] = [];
    const seen = new Set<string>();
    let current: string | null = endRid;
    while (current && !seen.has(current)) {
      const txn = dataset.transactions.get(current);
      if (!txn || txn.status !== 'COMMITTED') break;
      seen.add(current);
      chain.push(txn);
      current = txn.parentTransactionRid;
    }
    return chain;
  }

  #fileView(dataset: LocalDataset, endRid: string, startRid?: string, url?: URL): Map<string, LocalFileVersion> {
    const invalidRange = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['branchName?', 'branchName?, endTransactionRid', 'branchName?, startTransactionRid, endTransactionRid'],
      providedParameters: url ? [...url.searchParams.keys()] : [],
    });
    if (startRid !== undefined) {
      const startTxn = dataset.transactions.get(startRid);
      if (!startTxn || startTxn.status !== 'COMMITTED') {
        throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', { datasetRid: dataset.rid, transactionRid: startRid });
      }
    }
    const contributing: LocalTransaction[] = [];
    let reset = false;
    let matchedStart = startRid === undefined;
    for (const txn of this.#lineage(dataset, endRid)) {
      if (!reset) contributing.push(txn);
      if (txn.rid === startRid) {
        matchedStart = true;
        break;
      }
      if (txn.transactionType === 'SNAPSHOT' || txn.parentTransactionRid === null) {
        if (startRid === undefined) break;
        reset = true;
      }
    }
    if (!matchedStart) throw invalidRange();
    contributing.reverse();
    const files = new Map<string, LocalFileVersion>();
    for (const txn of contributing) {
      for (const change of txn.changes) {
        if ('deleted' in change) files.delete(change.path);
        else files.set(change.path, { ...change, transactionRid: txn.rid });
      }
    }
    return files;
  }

  #closeTime(createdTime: string): string {
    const now = new Date().toISOString();
    return now < createdTime ? createdTime : now;
  }

  #listTransactions(dataset: LocalDataset, url: URL, branchName?: string): LocalDatasetResult {
    if (url.searchParams.get('preview') !== 'true' || url.searchParams.getAll('preview').length !== 1) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
    }
    if (!checkDatasetQueryParams(url, ['pageSize', 'pageToken'])) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
    }
    const rawSize = url.searchParams.get('pageSize');
    if (rawSize !== null && (!/^\d+$/.test(rawSize) || (branchName !== undefined && Number(rawSize) > 50))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: rawSize });
    }
    if (branchName !== undefined && !dataset.branches.has(branchName)) {
      throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
    }
    const committed: Array<{ createdNanos: bigint; transaction: FoundryTransactionWire }> = [];
    for (const txn of dataset.transactions.values()) {
      if (txn.status !== 'COMMITTED') continue;
      if (branchName !== undefined && txn.branch !== branchName) continue;
      const createdNanos = transactionTimestampNanos(txn.createdTime) ?? (BigInt(Date.parse(txn.createdTime)) * 1_000_000n);
      committed.push({ createdNanos, transaction: this.#wireTransaction(txn) });
    }
    committed.sort((left, right) => left.createdNanos > right.createdNanos ? -1
      : left.createdNanos < right.createdNanos ? 1 : left.transaction.rid.localeCompare(right.transaction.rid, 'en'));
    const transactions = committed.map(entry => entry.transaction);
    const size = rawSize ?? (branchName !== undefined ? 20 : undefined);
    return {
      status: 200,
      json: page(transactions, size, url.searchParams.get('pageToken'),
        ['datasetTransactions', dataset.rid, branchName, transactions]),
    };
  }

  async handle(
    route: LocalDatasetRoute,
    method: string,
    url: URL,
    readJsonBody: () => Promise<unknown>,
    readRawBody: (limit: number) => Promise<Uint8Array | null>,
    contentTypeHeader: string | undefined,
  ): Promise<LocalDatasetResult> {
    const allowed = allowedLocalDatasetMethods(route);
    if (!allowed.includes(method)) {
      throw new StoreError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
    }

    switch (route.kind) {
      case 'view.create': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const parsed = parseCreateViewRequest(await readJsonBody());
        const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
        const resolvedBacking = deduplicateViewBackingDatasets(
          [],
          this.#resolveValidatedBackingDatasets(parsed.backingDatasets),
        );
        if (parsed.primaryKey !== undefined) {
          if (resolvedBacking.length === 0) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
          }
          validateViewPrimaryKeyAgainstSchemas(parsed.primaryKey, this.#collectBackingSchemas(resolvedBacking));
        }
        const key = JSON.stringify([parsed.parentFolderRid, parsed.viewName]);
        if (this.#nameIndex.has(key)) {
          throw new StoreError(409, 'CONFLICT', 'ResourceNameAlreadyExists', {
            parentFolderRid: parsed.parentFolderRid, displayName: parsed.viewName,
          });
        }
        if (this.#datasets.size >= MAX_LOCAL_DATASETS) {
          throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'DatasetTransactionWriteLimited');
        }
        const rid = 'ri.foundry.yataverse.dataset.' + randomUUID();
        const branchRecord: LocalViewBranch = {
          branch,
          backingDatasets: resolvedBacking,
          ...(parsed.primaryKey !== undefined ? { primaryKey: parsed.primaryKey } : {}),
        };
        const dataset: LocalDataset = {
          rid,
          name: parsed.viewName,
          parentFolderRid: parsed.parentFolderRid,
          defaultBranch: branch,
          isView: true,
          lastCreatedMs: 0,
          branches: new Map([[branch, { name: branch }]]),
          transactions: new Map(),
          openByBranch: new Map(),
          schemas: new Map(),
          viewBranches: new Map([[branch, branchRecord]]),
        };
        this.#datasets.set(rid, dataset);
        this.#nameIndex.set(key, rid);
        return { status: 200, json: this.#wireView(dataset, branchRecord) };
      }

      case 'view.get': {
        if (!checkDatasetQueryParams(url, ['branch'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const viewDatasetRid = decodeDatasetPathSegment(route.view);
        const rawBranch = url.searchParams.get('branch');
        if (rawBranch !== null && !isValidDatasetBranchName(rawBranch)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName: rawBranch });
        }
        const branch = rawBranch ?? DEFAULT_VIEW_BRANCH;
        const dataset = isDatasetRid(viewDatasetRid) ? this.#datasets.get(viewDatasetRid) : undefined;
        if (!dataset?.isView) {
          throw new StoreError(404, 'NOT_FOUND', 'ViewNotFound', { viewDatasetRid, branch });
        }
        const branchRecord = dataset.viewBranches.get(branch);
        if (!branchRecord) {
          throw new StoreError(404, 'NOT_FOUND', 'ViewNotFound', { viewDatasetRid, branch });
        }
        return { status: 200, json: this.#wireView(dataset, branchRecord) };
      }

      case 'view.addBackingDatasets':
      case 'view.replaceBackingDatasets':
      case 'view.removeBackingDatasets': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const viewDatasetRid = decodeDatasetPathSegment(route.view);
        const requireValidRid = route.kind !== 'view.removeBackingDatasets';
        const parsed = parseBackingDatasetsMutationRequest(await readJsonBody(), requireValidRid);
        const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
        const dataset = isDatasetRid(viewDatasetRid) ? this.#datasets.get(viewDatasetRid) : undefined;
        if (!dataset?.isView) {
          throw new StoreError(404, 'NOT_FOUND', 'ViewNotFound', { viewDatasetRid, branch });
        }
        const branchRecord = dataset.viewBranches.get(branch);
        if (!branchRecord) {
          throw new StoreError(404, 'NOT_FOUND', 'ViewNotFound', { viewDatasetRid, branch });
        }
        if (route.kind === 'view.removeBackingDatasets') {
          branchRecord.backingDatasets = removeViewBackingDatasets(branchRecord.backingDatasets, parsed.backingDatasets);
          return { status: 200, json: this.#wireView(dataset, branchRecord) };
        }
        const resolvedIncoming = this.#resolveValidatedBackingDatasets(parsed.backingDatasets, viewDatasetRid);
        const nextBacking = route.kind === 'view.addBackingDatasets'
          ? deduplicateViewBackingDatasets(branchRecord.backingDatasets, resolvedIncoming)
          : deduplicateViewBackingDatasets([], resolvedIncoming);
        if (branchRecord.primaryKey !== undefined) {
          if (nextBacking.length === 0) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
          }
          validateViewPrimaryKeyAgainstSchemas(branchRecord.primaryKey, this.#collectBackingSchemas(nextBacking));
        }
        branchRecord.backingDatasets = nextBacking;
        return { status: 200, json: this.#wireView(dataset, branchRecord) };
      }

      case 'view.addPrimaryKey': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const viewDatasetRid = decodeDatasetPathSegment(route.view);
        const parsed = parseAddPrimaryKeyRequest(await readJsonBody());
        const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
        const dataset = isDatasetRid(viewDatasetRid) ? this.#datasets.get(viewDatasetRid) : undefined;
        if (!dataset?.isView) {
          throw new StoreError(404, 'NOT_FOUND', 'ViewNotFound', { viewDatasetRid, branch });
        }
        const branchRecord = dataset.viewBranches.get(branch);
        if (!branchRecord) {
          throw new StoreError(404, 'NOT_FOUND', 'ViewNotFound', { viewDatasetRid, branch });
        }
        if (branchRecord.primaryKey !== undefined) {
          throw new StoreError(409, 'CONFLICT', 'ViewPrimaryKeyCannotBeModified', {});
        }
        if (branchRecord.backingDatasets.length === 0) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
        }
        validateViewPrimaryKeyAgainstSchemas(parsed.primaryKey, this.#collectBackingSchemas(branchRecord.backingDatasets));
        branchRecord.primaryKey = parsed.primaryKey;
        return { status: 200, json: this.#wireView(dataset, branchRecord) };
      }

      case 'dataset.create': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const { name, parentFolderRid } = parseCreateDatasetRequest(await readJsonBody());
        const key = JSON.stringify([parentFolderRid, name]);
        if (this.#nameIndex.has(key)) {
          throw new StoreError(409, 'CONFLICT', 'ResourceNameAlreadyExists', {
            parentFolderRid, displayName: name,
          });
        }
        if (this.#datasets.size >= MAX_LOCAL_DATASETS) {
          throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'DatasetTransactionWriteLimited');
        }
        const rid = 'ri.foundry.yataverse.dataset.' + randomUUID();
        const dataset: LocalDataset = {
          rid,
          name,
          parentFolderRid,
          defaultBranch: DEFAULT_DATASET_BRANCH,
          lastCreatedMs: 0,
          branches: new Map([[DEFAULT_DATASET_BRANCH, { name: DEFAULT_DATASET_BRANCH }]]),
          transactions: new Map(),
          openByBranch: new Map(),
          schemas: new Map(),
          viewBranches: new Map(),
        };
        this.#datasets.set(rid, dataset);
        this.#nameIndex.set(key, rid);
        return { status: 200, json: { rid, name, parentFolderRid } satisfies FoundryDatasetWire };
      }

      case 'dataset.get': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const dataset = this.#requireDataset(decodeDatasetPathSegment(route.dataset));
        return {
          status: 200,
          json: {
            rid: dataset.rid,
            name: dataset.name,
            parentFolderRid: dataset.parentFolderRid,
          } satisfies FoundryDatasetWire,
        };
      }

      case 'dataset.getSchedules': {
        if (!checkDatasetQueryParams(url, ['branchName', 'pageSize', 'pageToken'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
        const rawSize = parseDatasetPageSize(url);
        const dataset = this.#requireDataset(datasetRid);
        const branchName = branchParam ?? dataset.defaultBranch;
        if (!dataset.branches.has(branchName)) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
        }
        const schedules = selectDatasetSchedules(dataset.ops, branchName, dataset.defaultBranch);
        return {
          status: 200,
          json: page(schedules, rawSize, url.searchParams.get('pageToken'),
            ['datasetSchedules', dataset.rid, branchName, schedules]),
        };
      }

      case 'dataset.jobs': {
        requireDatasetPreviewMode(url);
        if (!checkDatasetQueryParams(url, ['branchName', 'pageSize', 'pageToken'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
        const rawSize = parseDatasetPageSize(url);
        const parsed = parseGetDatasetJobsRequest(await readJsonBody());
        const dataset = this.#requireDataset(datasetRid);
        const branchName = branchParam ?? dataset.defaultBranch;
        if (!dataset.branches.has(branchName)) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
        }
        const jobs = evaluateDatasetJobs(dataset.ops, branchName, dataset.defaultBranch, parsed);
        return {
          status: 200,
          json: page(jobs, rawSize, url.searchParams.get('pageToken'),
            ['datasetJobs', dataset.rid, branchName, parsed.normalized, jobs]),
        };
      }

      case 'transaction.build':
      case 'transaction.job': {
        requireDatasetPreviewMode(url);
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const transactionRid = decodeDatasetPathSegment(route.transaction);
        const dataset = this.#requireDataset(datasetRid);
        const txn = dataset.transactions.get(transactionRid);
        if (!txn) {
          throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', { datasetRid: dataset.rid, transactionRid });
        }
        const resultRid = route.kind === 'transaction.build'
          ? selectTransactionBuild(dataset.ops, transactionRid)
          : selectTransactionJob(dataset.ops, transactionRid);
        if (resultRid === undefined) return { status: 204, body: null };
        return { status: 200, json: resultRid };
      }

      case 'dataset.getHealthChecks':
      case 'dataset.getHealthCheckReports': {
        requireDatasetPreviewMode(url);
        if (!checkDatasetQueryParams(url, ['branchName'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
        const dataset = this.#requireDataset(datasetRid);
        const branchName = branchParam ?? dataset.defaultBranch;
        if (!dataset.branches.has(branchName)) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
        }
        if (route.kind === 'dataset.getHealthChecks') {
          return {
            status: 200,
            json: { data: selectDatasetHealthChecks(dataset.ops, branchName, dataset.defaultBranch) },
          };
        }
        return {
          status: 200,
          json: { data: selectDatasetHealthCheckReports(dataset.ops, branchName, dataset.defaultBranch) },
        };
      }

      case 'dataset.putSchema': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const dataset = this.#requireDataset(datasetRid);
        const { branchName, endTransactionRid, dataframeReader, schema } = parsePutDatasetSchemaRequest(await readJsonBody());
        const branch = branchName ?? dataset.defaultBranch;
        const head = dataset.branches.get(branch);
        if (!head) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName: branch });
        }
        const viewMissing = () => new StoreError(404, 'NOT_FOUND', 'DatasetViewNotFound', { datasetRid: dataset.rid, branch });
        let selectedEnd: string | undefined;
        if (endTransactionRid !== undefined) {
          const txn = dataset.transactions.get(endTransactionRid);
          if (!txn || txn.status !== 'COMMITTED' || txn.branch !== branch) throw viewMissing();
          selectedEnd = endTransactionRid;
        } else {
          selectedEnd = head.headTransactionRid;
        }
        if (!selectedEnd) throw viewMissing();
        const files = this.#fileView(dataset, selectedEnd);
        if (!files.size) throw viewMissing();

        const viewKey = this.#schemaViewKey(branch, selectedEnd);
        const value = JSON.stringify({ schema, dataframeReader });
        const payload = new TextEncoder().encode(value);
        if (payload.byteLength > DATASET_SCHEMA_BODY_LIMIT) {
          throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
        }
        const versionId = datasetReferenceUuid('schema-registration', dataset.rid, viewKey, value);
        const registration: LocalSchemaRegistration = {
          versionId,
          schema,
          dataframeReader,
          branchName: branch,
          endTransactionRid: selectedEnd,
        };
        const existing = dataset.schemas.get(viewKey);
        if (existing) {
          existing.versions.set(versionId, registration);
          existing.latest = versionId;
        } else {
          dataset.schemas.set(viewKey, { latest: versionId, versions: new Map([[versionId, registration]]) });
        }
        return { status: 200, json: this.#wireSchema(registration) };
      }

      case 'dataset.getSchema': {
        if (!checkDatasetQueryParams(url, ['branchName', 'endTransactionRid', 'versionId'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchParam = url.searchParams.get('branchName') ?? undefined;
        const transactionRid = url.searchParams.get('endTransactionRid') ?? undefined;
        const versionId = url.searchParams.get('versionId') ?? undefined;
        if ((branchParam !== undefined && !isDatasetBranch(branchParam))
            || (transactionRid !== undefined && !isDatasetTransactionRid(transactionRid))) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
            validCombinations: ['branchName?, endTransactionRid?, startTransactionRid?'],
            providedParameters: [...url.searchParams.keys()],
          });
        }
        const dataset = this.#requireDataset(datasetRid);
        const branchName = branchParam ?? dataset.defaultBranch;
        const schemaMissing = () => new StoreError(404, 'NOT_FOUND', 'SchemaNotFound', {
          datasetRid: dataset.rid, branchName, transactionRid,
        });
        let selectedEnd: string | undefined;
        if (transactionRid === undefined) {
          const branch = dataset.branches.get(branchName);
          if (!branch) {
            throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
          }
          selectedEnd = branch.headTransactionRid;
          if (!selectedEnd) throw schemaMissing();
        } else {
          const txn = dataset.transactions.get(transactionRid);
          if (!txn || txn.status !== 'COMMITTED' || txn.branch !== branchName) throw schemaMissing();
          selectedEnd = transactionRid;
        }
        const reg = this.#getRegisteredSchema(dataset, branchName, selectedEnd, versionId);
        if (!reg) throw schemaMissing();
        return { status: 200, json: this.#wireSchema(reg) };
      }

      case 'dataset.schemaBatch': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const requests = parseSchemaBatchRequests(await readJsonBody());
        const data: Record<string, GetDatasetSchemaResponse> = {};
        for (const [rid, req] of requests) {
          const dataset = this.#datasets.get(rid);
          if (!dataset) continue;
          const branchName = req.branchName ?? dataset.defaultBranch;
          let selectedEnd: string | undefined;
          if (req.endTransactionRid === undefined) {
            selectedEnd = dataset.branches.get(branchName)?.headTransactionRid;
          } else {
            const txn = dataset.transactions.get(req.endTransactionRid);
            if (txn && txn.status === 'COMMITTED' && txn.branch === branchName) {
              selectedEnd = req.endTransactionRid;
            }
          }
          if (!selectedEnd) continue;
          const reg = this.#getRegisteredSchema(dataset, branchName, selectedEnd, req.versionId);
          if (reg) data[rid] = this.#wireSchema(reg);
        }
        return { status: 200, json: { data } };
      }

      case 'dataset.readTable': {
        const validationUrl = new URL(url);
        validationUrl.searchParams.delete('columns');
        if (!checkDatasetQueryParams(validationUrl, ['branchName', 'startTransactionRid', 'endTransactionRid', 'format', 'rowLimit'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchParam = url.searchParams.get('branchName') ?? undefined;
        const transactionRid = url.searchParams.get('endTransactionRid') ?? undefined;
        const startTransactionRid = url.searchParams.get('startTransactionRid') ?? undefined;
        if ((branchParam !== undefined && !isDatasetBranch(branchParam))
            || (transactionRid !== undefined && !isDatasetTransactionRid(transactionRid))
            || (startTransactionRid !== undefined && !isDatasetTransactionRid(startTransactionRid))) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
            validCombinations: ['branchName?, endTransactionRid?, startTransactionRid?'],
            providedParameters: [...url.searchParams.keys()],
          });
        }
        if (startTransactionRid !== undefined && transactionRid === undefined) {
          throw invalidTableRange(url);
        }
        const dataset = this.#requireDataset(datasetRid);
        const branchName = branchParam ?? dataset.defaultBranch;
        if (dataset.isView) {
          const format = savedSqlFormat(url.searchParams.get('format'));
          if (!format) throw invalidTableSelection(url);
          parseTableRowLimit(url);
          throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid: dataset.rid });
        }
        let selectedEnd: string | undefined;
        if (transactionRid === undefined) {
          const branch = dataset.branches.get(branchName);
          if (!branch) {
            throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
          }
          selectedEnd = branch.headTransactionRid;
          if (!selectedEnd) {
            const format = savedSqlFormat(url.searchParams.get('format'));
            if (!format) throw invalidTableSelection(url);
            parseTableRowLimit(url);
            throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid: dataset.rid });
          }
        } else {
          const txn = dataset.transactions.get(transactionRid);
          if (!txn || txn.status !== 'COMMITTED' || txn.branch !== branchName) {
            throw new StoreError(404, 'NOT_FOUND', 'SchemaNotFound', {
              datasetRid: dataset.rid, branchName, transactionRid,
            });
          }
          selectedEnd = transactionRid;
        }
        const format = savedSqlFormat(url.searchParams.get('format'));
        if (!format) throw invalidTableSelection(url);
        const limit = parseTableRowLimit(url);
        const reg = this.#getRegisteredSchema(dataset, branchName, selectedEnd);
        if (!reg || reg.dataframeReader === 'DATASOURCE') {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid: dataset.rid });
        }
        const decoder = this.#decoders[reg.dataframeReader];
        if (!decoder) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid: dataset.rid });
        }
        const files = this.#fileView(dataset, selectedEnd, startTransactionRid, url);
        const ordered = [...files.values()].sort((left, right) => compareCodeUnits(left.path, right.path));
        const table = await decoder(dataset.rid, reg.schema.fieldSchemaList, ordered, limit);
        const { bytes, contentType } = serializeDatasetTableResponse(dataset.rid, table, url, format, limit);
        return { status: 200, raw: bytes, contentType };
      }

      case 'branch.collection': {
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        if (method === 'GET') {
          if (!checkDatasetQueryParams(url, ['pageSize', 'pageToken'])) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
          }
          const dataset = this.#requireDataset(datasetRid);
          const branches = [...dataset.branches.keys()].sort().map(name => this.#wireBranch(dataset.branches.get(name)!));
          return {
            status: 200,
            json: page(branches, url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
              ['datasetBranches', dataset.rid, branches]),
          };
        }
        // POST: Branch.create
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const { name, transactionRid } = parseCreateBranchRequest(await readJsonBody());
        const dataset = this.#requireDataset(datasetRid);
        if (dataset.branches.has(name)) {
          throw new StoreError(409, 'CONFLICT', 'BranchAlreadyExists', { datasetRid: dataset.rid, branchName: name });
        }
        if (transactionRid !== undefined) {
          const txn = dataset.transactions.get(transactionRid);
          if (!txn) {
            throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', { datasetRid: dataset.rid, transactionRid });
          }
          if (txn.status !== 'COMMITTED') {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'TransactionNotCommitted', {
              datasetRid: dataset.rid, transactionRid, transactionStatus: txn.status,
            });
          }
        }
        const created: LocalBranch = transactionRid !== undefined ? { name, headTransactionRid: transactionRid } : { name };
        dataset.branches.set(name, created);
        return { status: 200, json: this.#wireBranch(created) };
      }

      case 'branch.item': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchName = decodeDatasetPathSegment(route.branch);
        if (!isValidDatasetBranchName(branchName)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName });
        }
        const dataset = this.#requireDataset(datasetRid);
        if (method === 'GET') {
          const branch = dataset.branches.get(branchName);
          if (!branch) {
            throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
          }
          return { status: 200, json: this.#wireBranch(branch) };
        }
        // DELETE: Branch.deleteBranch
        if (branchName === dataset.defaultBranch) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'DeleteBranchPermissionDenied', {
            datasetRid: dataset.rid, branchName,
          });
        }
        if (!dataset.branches.has(branchName)) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
        }
        if (dataset.openByBranch.has(branchName)) {
          throw new StoreError(409, 'CONFLICT', 'OpenTransactionAlreadyExists', {
            datasetRid: dataset.rid, branchName,
          });
        }
        dataset.branches.delete(branchName);
        return { status: 204, body: null };
      }

      case 'branch.transactions': {
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const branchName = decodeDatasetPathSegment(route.branch);
        const dataset = this.#requireDataset(datasetRid);
        return this.#listTransactions(dataset, url, branchName);
      }

      case 'transaction.collection': {
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        if (method === 'GET') {
          const dataset = this.#requireDataset(datasetRid);
          return this.#listTransactions(dataset, url);
        }
        const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
        if (!checkDatasetQueryParams(url, ['branchName'])) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const dataset = this.#requireDataset(datasetRid);
        const branchName = branchParam ?? dataset.defaultBranch;
        const branch = dataset.branches.get(branchName);
        if (!branch) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
        }
        const { transactionType } = parseCreateTransactionRequest(dataset.rid, await readJsonBody());
        if (dataset.openByBranch.has(branchName)) {
          throw new StoreError(409, 'CONFLICT', 'OpenTransactionAlreadyExists', {
            datasetRid: dataset.rid, branchName,
          });
        }
        const rid = 'ri.foundry.yataverse.transaction.' + randomUUID();
        const txn: LocalTransaction = {
          rid,
          branch: branchName,
          transactionType,
          status: 'OPEN',
          createdTime: this.#nextCreatedTime(dataset),
          parentTransactionRid: branch.headTransactionRid ?? null,
          changes: [],
        };
        dataset.transactions.set(rid, txn);
        dataset.openByBranch.set(branchName, rid);
        return { status: 200, json: this.#wireTransaction(txn) };
      }

      case 'transaction.get': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const transactionRid = decodeDatasetPathSegment(route.transaction);
        const dataset = this.#requireDataset(datasetRid);
        const txn = dataset.transactions.get(transactionRid);
        if (!txn) {
          throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', { datasetRid: dataset.rid, transactionRid });
        }
        return { status: 200, json: this.#wireTransaction(txn) };
      }

      case 'transaction.close': {
        if (!checkDatasetQueryParams(url)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const transactionRid = decodeDatasetPathSegment(route.transaction);
        const dataset = this.#requireDataset(datasetRid);
        const txn = dataset.transactions.get(transactionRid);
        if (!txn) {
          throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', { datasetRid: dataset.rid, transactionRid });
        }
        if (txn.status !== 'OPEN') {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'TransactionNotOpen', {
            datasetRid: dataset.rid, transactionRid, transactionStatus: txn.status,
          });
        }
        txn.closedTime = this.#closeTime(txn.createdTime);
        dataset.openByBranch.delete(txn.branch);
        if (route.action === 'abort') {
          txn.status = 'ABORTED';
          txn.changes = [];
          return { status: 200, json: this.#wireTransaction(txn) };
        }
        txn.status = 'COMMITTED';
        const branch = dataset.branches.get(txn.branch);
        if (branch) branch.headTransactionRid = txn.rid;
        return { status: 200, json: this.#wireTransaction(txn) };
      }

      case 'file.upload':
      case 'file.item':
      case 'file.content':
      case 'file.list': {
        const isWrite = route.kind === 'file.upload' || (route.kind === 'file.item' && method === 'DELETE');
        if (isWrite) {
          const upload = route.kind === 'file.upload';
          const datasetRid = decodeDatasetPathSegment(route.dataset);
          const filePath = decodeDatasetPathSegment(route.file);
          const ridParam = url.searchParams.get('transactionRid');
          const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
          const typeParam = url.searchParams.get('transactionType');
          const invalidCombination = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
            validCombinations: upload
              ? ['branchName?, transactionType?', 'transactionRid, branchName?, transactionType?']
              : ['branchName?', 'transactionRid, branchName?'],
            providedParameters: [...url.searchParams.keys()],
          });
          if (!checkDatasetQueryParams(url, upload ? ['transactionRid', 'branchName', 'transactionType'] : ['transactionRid', 'branchName'])) {
            throw invalidCombination();
          }
          if (!isDatasetFilePath(filePath)) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFilePath', { filePath });
          }
          const dataset = this.#requireDataset(datasetRid);

          const readChange = async (updatedTime: string): Promise<DatasetFileChange> => {
            if (!upload) return { path: filePath, deleted: true };
            if (contentTypeHeader?.split(';', 1)[0].trim().toLowerCase() !== 'application/octet-stream') {
              throw new StoreError(415, 'INVALID_ARGUMENT', 'UnsupportedMediaType');
            }
            const bytes = await readRawBody(MAX_LOCAL_DATASET_FILE_BYTES);
            if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
            return { path: filePath, bytes, updatedTime };
          };

          const checkBase = (branchName: string, parentRid: string | null, txnRid: string, txnType: DatasetTransactionType) => {
            if (txnType === 'SNAPSHOT') return;
            const baseFiles = parentRid ? this.#fileView(dataset, parentRid) : new Map<string, LocalFileVersion>();
            if (txnType === 'DELETE' && !baseFiles.has(filePath)) {
              throw new StoreError(404, 'NOT_FOUND', 'FileNotFoundOnBranch', {
                datasetRid: dataset.rid, branchName, path: filePath,
              });
            }
            if (txnType === 'APPEND' && baseFiles.has(filePath)) {
              throw new StoreError(404, 'NOT_FOUND', 'FileAlreadyExists', {
                datasetRid: dataset.rid, transactionRid: txnRid, path: filePath,
              });
            }
          };

          if (ridParam === null) {
            const implicitType = upload
              ? DATASET_TRANSACTION_TYPES.find(value => value === (typeParam ?? 'UPDATE'))
              : 'DELETE';
            if (!implicitType || (upload && implicitType === 'DELETE')) {
              throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionType', {
                datasetRid: dataset.rid, transactionType: typeParam,
              });
            }
            const branchName = branchParam ?? dataset.defaultBranch;
            const branch = dataset.branches.get(branchName);
            if (!branch) {
              throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName });
            }
            if (dataset.openByBranch.has(branchName)) {
              throw new StoreError(409, 'CONFLICT', 'OpenTransactionAlreadyExists', {
                datasetRid: dataset.rid, branchName,
              });
            }
            const rid = 'ri.foundry.yataverse.transaction.' + randomUUID();
            checkBase(branchName, branch.headTransactionRid ?? null, rid, implicitType);
            const createdTime = this.#nextCreatedTime(dataset);
            const change = await readChange(createdTime);
            const txn: LocalTransaction = {
              rid,
              branch: branchName,
              transactionType: implicitType,
              status: 'COMMITTED',
              createdTime,
              closedTime: this.#closeTime(createdTime),
              parentTransactionRid: branch.headTransactionRid ?? null,
              changes: [change],
            };
            dataset.transactions.set(rid, txn);
            branch.headTransactionRid = rid;
            if ('deleted' in change) return { status: 204, body: null };
            return {
              status: 200,
              json: {
                path: change.path,
                transactionRid: rid,
                sizeBytes: String(change.bytes.byteLength),
                updatedTime: change.updatedTime,
              } satisfies FoundryFileWire,
            };
          }

          // Explicit open transaction
          const txn = dataset.transactions.get(ridParam);
          if (!txn) {
            throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', {
              datasetRid: dataset.rid, transactionRid: ridParam,
            });
          }
          if (txn.status !== 'OPEN') {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'TransactionNotOpen', {
              datasetRid: dataset.rid, transactionRid: ridParam, transactionStatus: txn.status,
            });
          }
          if ((branchParam !== undefined && branchParam !== txn.branch)
              || (typeParam !== null && typeParam !== txn.transactionType)) {
            throw invalidCombination();
          }
          if ((txn.transactionType === 'DELETE') === upload) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionType', {
              datasetRid: dataset.rid, transactionRid: ridParam, transactionType: txn.transactionType,
            });
          }
          checkBase(txn.branch, txn.parentTransactionRid, ridParam, txn.transactionType);
          const change = await readChange(new Date().toISOString());
          if (txn.changes.some(item => item.path === filePath)) {
            if (upload) {
              throw new StoreError(404, 'NOT_FOUND', 'FileAlreadyExists', {
                datasetRid: dataset.rid, transactionRid: ridParam, path: filePath,
              });
            }
            throw new StoreError(404, 'NOT_FOUND', 'FileNotFoundOnBranch', {
              datasetRid: dataset.rid, branchName: txn.branch, path: filePath,
            });
          }
          txn.changes.push(change);
          if ('deleted' in change) return { status: 204, body: null };
          return {
            status: 200,
            json: {
              path: change.path,
              transactionRid: ridParam,
              sizeBytes: String(change.bytes.byteLength),
              updatedTime: change.updatedTime,
            } satisfies FoundryFileWire,
          };
        }

        // File reads: list / get / content
        const datasetRid = decodeDatasetPathSegment(route.dataset);
        const filePath = route.kind === 'file.list' ? undefined : decodeDatasetPathSegment(route.file);
        const branchName = url.searchParams.get('branchName') ?? undefined;
        const start = url.searchParams.get('startTransactionRid') ?? undefined;
        const end = url.searchParams.get('endTransactionRid') ?? undefined;
        const selectKeys = ['branchName', 'startTransactionRid', 'endTransactionRid'];
        const query = new URL(url);
        if (filePath === undefined) {
          selectKeys.push('pageSize', 'pageToken', 'pathPrefix');
          if (query.searchParams.get('pathPrefix') === '' && query.searchParams.getAll('pathPrefix').length === 1) {
            query.searchParams.delete('pathPrefix');
          }
        }
        if (!checkDatasetQueryParams(query, selectKeys)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
        }
        if (branchName !== undefined && !isValidDatasetBranchName(branchName)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName });
        }
        const invalidRange = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
          validCombinations: ['branchName?', 'branchName?, endTransactionRid', 'branchName?, startTransactionRid, endTransactionRid'],
          providedParameters: [...url.searchParams.keys()],
        });
        if ((start !== undefined && (!end || !isDatasetTransactionRid(start)))
            || (end !== undefined && !isDatasetTransactionRid(end))) {
          throw invalidRange();
        }
        if (filePath !== undefined && !isDatasetFilePath(filePath)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFilePath', { filePath });
        }

        const dataset = this.#requireDataset(datasetRid);
        const targetBranchName = branchName ?? dataset.defaultBranch;
        const needsHead = end === undefined || branchName !== undefined;
        const headBranch = needsHead ? dataset.branches.get(targetBranchName) : undefined;
        if (needsHead && !headBranch) {
          throw new StoreError(404, 'NOT_FOUND', 'BranchNotFound', { datasetRid: dataset.rid, branchName: targetBranchName });
        }

        let files: Map<string, LocalFileVersion>;
        let selectedEnd: string | null;
        if (end === undefined) {
          selectedEnd = headBranch!.headTransactionRid ?? null;
          files = selectedEnd === null ? new Map() : this.#fileView(dataset, selectedEnd);
        } else {
          const endTxn = dataset.transactions.get(end);
          if (!endTxn || endTxn.status !== 'COMMITTED') {
            throw new StoreError(404, 'NOT_FOUND', 'TransactionNotFound', { datasetRid: dataset.rid, transactionRid: end });
          }
          if (branchName !== undefined) {
            const headRid = headBranch!.headTransactionRid;
            if (!headRid || !this.#lineage(dataset, headRid).some(item => item.rid === end)) {
              throw invalidRange();
            }
          }
          selectedEnd = end;
          files = this.#fileView(dataset, end, start, url);
        }

        const metadata = ({ path, updatedTime, bytes, transactionRid }: LocalFileVersion): FoundryFileWire => ({
          path,
          updatedTime,
          sizeBytes: String(bytes.byteLength),
          transactionRid,
        });

        if (filePath !== undefined) {
          const file = files.get(filePath);
          if (!file) {
            if (end !== undefined) {
              throw new StoreError(404, 'NOT_FOUND', 'FileNotFoundOnTransactionRange', {
                datasetRid: dataset.rid, startTransactionRid: start, endTransactionRid: end, path: filePath,
              });
            }
            throw new StoreError(404, 'NOT_FOUND', 'FileNotFoundOnBranch', {
              datasetRid: dataset.rid, branchName: targetBranchName, path: filePath,
            });
          }
          if (route.kind === 'file.content') {
            return { status: 200, raw: file.bytes, contentType: 'application/octet-stream' };
          }
          return { status: 200, json: metadata(file) };
        }

        const prefix = url.searchParams.get('pathPrefix') ?? '';
        const exact = files.get(prefix);
        const matching = exact ? [exact] : [...files.values()]
          .filter(file => file.path.startsWith(prefix))
          .sort((left, right) => compareCodeUnits(left.path, right.path));
        const items = matching.map(metadata);
        return {
          status: 200,
          json: page(items, url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
            ['datasetFiles', dataset.rid, branchName, start, selectedEnd, prefix, items]),
        };
      }
    }
  }
}
