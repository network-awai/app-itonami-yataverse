import { randomUUID } from 'node:crypto';
import {
  isDatasetBranch, isDatasetFilePath, isDatasetRid, isDatasetTransactionRid, looksLikeDatasetResourceId,
} from './foundry-dataset-reference.mts';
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
const datasetGetRoute = /^\/api\/v2\/datasets\/([^/]+)$/;
const datasetBranchesRoute = /^\/api\/v2\/datasets\/([^/]+)\/branches(?:\/([^/]+))?$/;
const datasetTransactionsRoute = /^\/api\/v2\/datasets\/([^/]+)\/transactions(?:\/([^/]+)(?:\/(commit|abort))?)?$/;
const datasetFilesRoute = /^\/api\/v2\/datasets\/([^/]+)\/files(?:\/([^/]+)(?:\/(content|upload))?)?$/;

export type LocalDatasetRoute =
  | { kind: 'dataset.create' }
  | { kind: 'dataset.get'; dataset: string }
  | { kind: 'branch.collection'; dataset: string }
  | { kind: 'branch.item'; dataset: string; branch: string }
  | { kind: 'transaction.collection'; dataset: string }
  | { kind: 'transaction.get'; dataset: string; transaction: string }
  | { kind: 'transaction.close'; dataset: string; transaction: string; action: 'commit' | 'abort' }
  | { kind: 'file.list'; dataset: string }
  | { kind: 'file.item'; dataset: string; file: string }
  | { kind: 'file.content'; dataset: string; file: string }
  | { kind: 'file.upload'; dataset: string; file: string };

export function matchLocalDatasetRoute(pathname: string): LocalDatasetRoute | undefined {
  if (datasetCreateRoute.test(pathname)) return { kind: 'dataset.create' };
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
  const dataset = datasetGetRoute.exec(pathname);
  if (dataset) return { kind: 'dataset.get', dataset: dataset[1] };
  return undefined;
}

export function allowedLocalDatasetMethods(route: LocalDatasetRoute): readonly string[] {
  switch (route.kind) {
    case 'dataset.create': return ['POST'];
    case 'dataset.get': return ['GET'];
    case 'branch.collection': return ['GET', 'POST'];
    case 'branch.item': return ['GET', 'DELETE'];
    case 'transaction.collection': return ['POST'];
    case 'transaction.get': return ['GET'];
    case 'transaction.close': return ['POST'];
    case 'file.list': return ['GET'];
    case 'file.item': return ['GET', 'DELETE'];
    case 'file.content': return ['GET'];
    case 'file.upload': return ['POST'];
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

interface LocalDataset {
  rid: string;
  name: string;
  parentFolderRid: string;
  defaultBranch: string;
  branches: Map<string, LocalBranch>;
  transactions: Map<string, LocalTransaction>;
  openByBranch: Map<string, string>;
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

  #requireDataset(datasetRid: string): LocalDataset {
    if (!isDatasetRid(datasetRid)) {
      throw new StoreError(404, 'NOT_FOUND', 'DatasetNotFound', { datasetRid });
    }
    const dataset = this.#datasets.get(datasetRid);
    if (!dataset) throw new StoreError(404, 'NOT_FOUND', 'DatasetNotFound', { datasetRid });
    return dataset;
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
          branches: new Map([[DEFAULT_DATASET_BRANCH, { name: DEFAULT_DATASET_BRANCH }]]),
          transactions: new Map(),
          openByBranch: new Map(),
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

      case 'transaction.collection': {
        const datasetRid = decodeDatasetPathSegment(route.dataset);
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
          createdTime: new Date().toISOString(),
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
            const createdTime = new Date().toISOString();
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
