import { createHash, randomUUID } from 'node:crypto';
import type { Transaction } from '@osdk/foundry.datasets';
import {
  isDatasetBranch, isDatasetFilePath, isDatasetTransactionRid, looksLikeDatasetResourceId,
} from '../../src/foundry-dataset-reference.mts';
import {
  DEFAULT_DATASET_BRANCH, parseCreateBranchRequest, parseCreateDatasetRequest, parseCreateTransactionRequest,
} from '../../src/foundry-datasets.mts';
import type { DatasetFileChange } from '../../src/ontology.mts';
import { StoreError } from '../../src/osdk/store.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, visibleBranches, type DatasetResource, type DatasetResolver,
} from './foundry-dataset-reads.mts';
import type {
  DatasetAnchor, DatasetPredecessor, DatasetSchemaHead, DatasetSchemaRecord, DatasetTransactionRecord,
  FoundryDatasetRevision, ManagedDatasetRecord, ManagedViewBranchRecord,
} from './foundry-dataset-revision-do.mts';
import {
  datasetFileBytesLimit, datasetTransactionUnavailable, type DatasetTransactionCars,
} from './foundry-dataset-cars.mts';
import { datasetFileView } from './foundry-dataset-files.mts';
import { datasetTransactionTypes } from './foundry-dataset-sql.mts';
import type { SnapshotReader } from './foundry-private-snapshots.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

export const DATASETS_WRITE_SCOPE = 'api:datasets-write';
export const datasetCloseRoute = /^\/api\/v2\/datasets\/([^/]+)\/transactions\/([^/]+)\/(abort|commit)$/;
export const datasetUploadRoute = /^\/api\/v2\/datasets\/([^/]+)\/files\/([^/]+)\/upload$/;

type Coordinator = Pick<FoundryDatasetRevision,
  'createDataset' | 'getDataset' | 'createBranch' | 'deleteBranch'
  | 'createViewBranch' | 'getViewBranch' | 'putViewBranch' | 'addViewPrimaryKey'
  | 'create' | 'abort' | 'getTransaction' | 'published' | 'save' | 'publishImplicit' | 'getDatasetSchema' | 'putDatasetSchema'>;
type Namespace = { getByName(name: string): Coordinator };
type ReadBody = (source: Request, limit: number) => Promise<Uint8Array | null>;
type FileChangeRequest = { mode: 'upload' | 'delete'; dataset: string; file: string };

function checkedBranch(branch: string | null) {
  if (branch === null) return undefined;
  if (!isDatasetBranch(branch) || looksLikeDatasetResourceId.test(branch)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName: branch });
  }
  return branch;
}

const permission = (name: string, parameters: Record<string, string>) =>
  new StoreError(403, 'PERMISSION_DENIED', name, parameters);
const transactionMissing = (datasetRid: string, transactionRid: string) =>
  notFound('TransactionNotFound', { datasetRid, transactionRid });
const notOpen = (datasetRid: string, transactionRid: string, transactionStatus: Transaction['status']) =>
  new StoreError(400, 'INVALID_ARGUMENT', 'TransactionNotOpen', { datasetRid, transactionRid, transactionStatus });
const conflict = (datasetRid: string) =>
  new StoreError(409, 'CONFLICT', 'DatasetTransactionConflict', { datasetRid });

const alreadyOpen = (datasetRid: string, branchName: string) =>
  new StoreError(409, 'CONFLICT', 'OpenTransactionAlreadyExists', { datasetRid, branchName });
const generatedTransactionRid = () => 'ri.foundry.yataverse.transaction.' + randomUUID();
const missingFile = (datasetRid: string, branchName: string, path: string) =>
  notFound('FileNotFoundOnBranch', { datasetRid, branchName, path });
const duplicateFile = (datasetRid: string, transactionRid: string, path: string) =>
  notFound('FileAlreadyExists', { datasetRid, transactionRid, path });

async function requireFileBase(resolver: DatasetResolver, resource: DatasetResource, branch: string, base: DatasetPredecessor,
  transactionRid: string, transactionType: Transaction['transactionType'], filePath: string,
) {
  if (transactionType === 'SNAPSHOT') return;
  if (base.parentTransactionRid === null) {
    if (transactionType === 'DELETE') throw missingFile(resource.rid, branch, filePath);
    return;
  }
  const { files } = await datasetFileView(resolver, resource, base.parentTransactionRid);
  if (transactionType === 'DELETE' && !files.has(filePath)) throw missingFile(resource.rid, branch, filePath);
  if (transactionType === 'APPEND' && files.has(filePath)) throw duplicateFile(resource.rid, transactionRid, filePath);
}

async function readFileChange(upload: boolean, filePath: string, request: Request, read: ReadBody, updatedTime: string,
  charge: (bytes: number) => Promise<void>,
): Promise<DatasetFileChange> {
  if (!upload) return { path: filePath, deleted: true };
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/octet-stream') {
    throw new StoreError(415, 'INVALID_ARGUMENT', 'UnsupportedMediaType');
  }
  const bytes = await read(request, datasetFileBytesLimit);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  await charge(bytes.byteLength);
  return { path: filePath, bytes, updatedTime };
}

function fileChangeResponse(transactionRid: string, change: DatasetFileChange) {
  if ('deleted' in change) return new Response(null, { status: 204 });
  return Response.json({
    path: change.path, transactionRid, sizeBytes: String(change.bytes.byteLength), updatedTime: change.updatedTime,
  });
}

function predecessorTable(base: DatasetPredecessor): string {
  return base.anchor?.table ?? base.table ?? 'files';
}

function sameAnchor(left: DatasetAnchor | null, right: DatasetAnchor | null) {
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  return left.basisCid === right.basisCid && left.table === right.table && left.transactionRid === right.transactionRid;
}

function predecessor(resource: DatasetResource, branch: string): DatasetPredecessor {
  const pin = resource.branches.get(branch)!;
  if ('managedEmpty' in pin) {
    return { anchor: null, table: pin.table, parentTransactionRid: null };
  }
  const { basisCid, table, transactionRid } = pin;
  return {
    anchor: pin.managed ? pin.managed.anchor : { basisCid, table, transactionRid },
    table,
    parentTransactionRid: transactionRid,
  };
}

function currentPredecessor(resource: DatasetResource, record: DatasetTransactionRecord): DatasetPredecessor {
  const selected = predecessor(resource, record.branch);
  const expected = record.predecessor;
  if (expected && (!sameAnchor(expected.anchor, selected.anchor)
      || predecessorTable(expected) !== predecessorTable(selected)
      || expected.parentTransactionRid !== selected.parentTransactionRid)) {
    throw conflict(resource.rid);
  }
  return selected;
}

export function datasetTransactionWriter(namespace: Namespace | undefined, reader: SnapshotReader, cars: DatasetTransactionCars) {
  function actor(datasetRid: string) {
    return createHash('sha256').update(JSON.stringify([reader.ontologyRid, datasetRid, reader.subject, reader.clientId])).digest('hex');
  }
  function canWrite(resource: DatasetResource) {
    return resource.writers?.some(writer => writer.subject === reader.subject && writer.clientId === reader.clientId) ?? false;
  }
  function coordinator(datasetRid: string) {
    if (!namespace) throw datasetTransactionUnavailable();
    return namespace.getByName(JSON.stringify([reader.ontologyRid, datasetRid]));
  }
  function catalogCoordinator() {
    if (!namespace) throw datasetTransactionUnavailable();
    return namespace.getByName(JSON.stringify([reader.ontologyRid, '__datasets_catalog__']));
  }
  async function rpc<T>(call: () => Promise<T>): Promise<T> {
    try { return await call(); }
    catch { throw datasetTransactionUnavailable(); }
  }

  async function dataset(resolver: DatasetResolver, rid: string) {
    const resource = await readableDataset(resolver, rid);
    if (!resource) throw notFound('DatasetNotFound', { datasetRid: rid });
    return resource;
  }

  async function readableBranch(resource: DatasetResource, branch: string, resolver: DatasetResolver) {
    const pin = resource.branches.get(branch);
    if (pin && 'managedEmpty' in pin) return true;
    return resolver.read(resource, branch).catch(error => denyHidden(error, true));
  }

  async function requireBranch(resource: DatasetResource, branch: string, resolver: DatasetResolver) {
    if (await readableBranch(resource, branch, resolver)) return;
    if ((await visibleBranches(resolver, resource).next()).done) throw notFound('DatasetNotFound', { datasetRid: resource.rid });
    throw notFound('BranchNotFound', { datasetRid: resource.rid, branchName: branch });
  }

  async function publishImplicit(resource: DatasetResource, resolver: DatasetResolver, openResolver: () => DatasetResolver,
    branch: string, transactionType: Transaction['transactionType'], operation: {
      filePath: string; upload: boolean; request: Request; read: ReadBody; now: () => Date; charge: (bytes: number) => Promise<void>;
    },
  ) {
    const datasetRid = resource.rid;
    const rid = generatedTransactionRid();
    const owner = actor(datasetRid);
    const createdTime = operation.now().toISOString();
    let candidate: { basisCid: string; table: string; change: DatasetFileChange } | undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      await requireBranch(resource, branch, resolver);
      const base = predecessor(resource, branch);
      const table = predecessorTable(base);
      await requireFileBase(resolver, resource, branch, base, rid, transactionType, operation.filePath);
      if (!candidate) {
        const change = await readFileChange(operation.upload, operation.filePath, operation.request, operation.read, createdTime, operation.charge);
        candidate = { change, table, basisCid: await cars.save(datasetRid, rid, table, [change]) };
      }
      if (candidate.table !== table) throw conflict(datasetRid);
      const draft = { ...base, basisCid: candidate.basisCid };
      const transaction = {
        rid, transactionType, status: 'COMMITTED' as const, createdTime,
        closedTime: new Date(Math.max(operation.now().getTime(), Date.parse(createdTime))).toISOString(),
      };
      const result = await rpc(() => coordinator(datasetRid).publishImplicit(branch, owner, transaction, draft));
      if (result === 'committed') return fileChangeResponse(rid, candidate.change);
      if (result === 'open') throw alreadyOpen(datasetRid, branch);
      resolver = openResolver();
      resource = await dataset(resolver, datasetRid);
    }
    throw conflict(datasetRid);
  }

  async function find(resource: DatasetResource, rid: string, resolver: DatasetResolver) {
    if (!canWrite(resource) || !isDatasetTransactionRid(rid)) return undefined;
    const record = await rpc(() => coordinator(resource.rid).getTransaction(rid, actor(resource.rid)));
    if (record && await readableBranch(resource, record.branch, resolver)) return record;
  }

  async function openRecord(resource: DatasetResource, rid: string, resolver: DatasetResolver, permissionName: string) {
    const datasetRid = resource.rid;
    const pin = resource.transactions.get(rid);
    if (pin && await resolver.read(resource, pin.branch, rid).catch(error => denyHidden(error, true))) {
      if (!canWrite(resource)) throw permission(permissionName, { datasetRid, transactionRid: rid });
      throw notOpen(datasetRid, rid, 'COMMITTED');
    }
    const record = await find(resource, rid, resolver);
    if (!record) {
      if ((await visibleBranches(resolver, resource).next()).done) throw notFound('DatasetNotFound', { datasetRid });
      throw transactionMissing(datasetRid, rid);
    }
    if (record.transaction.status !== 'OPEN') throw notOpen(datasetRid, rid, record.transaction.status);
    return record;
  }

  return {
    canWrite,
    createCatalogDataset: (record: ManagedDatasetRecord) => rpc(() => catalogCoordinator().createDataset(record)),
    getDataset: (datasetRid: string) => rpc(() => catalogCoordinator().getDataset(datasetRid)),
    createViewBranch: (viewDatasetRid: string, record: ManagedViewBranchRecord) =>
      rpc(() => coordinator(viewDatasetRid).createViewBranch(record)),
    getViewBranch: (viewDatasetRid: string, branch: string) =>
      rpc(() => coordinator(viewDatasetRid).getViewBranch(branch)),
    putViewBranch: (viewDatasetRid: string, record: ManagedViewBranchRecord) =>
      rpc(() => coordinator(viewDatasetRid).putViewBranch(record)),
    addViewPrimaryKey: (viewDatasetRid: string, branch: string, primaryKey: NonNullable<ManagedViewBranchRecord['primaryKey']>) =>
      rpc(() => coordinator(viewDatasetRid).addViewPrimaryKey(branch, primaryKey)),
    getDatasetSchema: (datasetRid: string, view: string, versionId?: string) =>
      rpc(() => coordinator(datasetRid).getDatasetSchema(view, versionId)),
    putDatasetSchema: (datasetRid: string, view: string, record: DatasetSchemaRecord, head?: DatasetSchemaHead) =>
      rpc(() => coordinator(datasetRid).putDatasetSchema(view, record, head)),
    published: (datasetRid: string) => rpc(() => coordinator(datasetRid).published()),

    async createDataset(request: Request, url: URL, read: ReadBody, now: () => Date) {
      if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      const bytes = await read(request, 4096);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body: unknown;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      const { name, parentFolderRid } = parseCreateDatasetRequest(body);
      const rid = 'ri.foundry.yataverse.dataset.' + randomUUID();
      const result = await rpc(() => catalogCoordinator().createDataset({
        rid,
        name,
        parentFolderRid,
        defaultBranch: DEFAULT_DATASET_BRANCH,
        owner: { subject: reader.subject, clientId: reader.clientId },
        createdTime: now().toISOString(),
      }));
      if (result === 'exists') {
        throw new StoreError(409, 'CONFLICT', 'ResourceNameAlreadyExists', {
          parentFolderRid, displayName: name,
        });
      }
      return Response.json({ rid, name, parentFolderRid });
    },

    async createBranch(datasetSegment: string, request: Request, url: URL, resolver: DatasetResolver, read: ReadBody, now: () => Date) {
      if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      const datasetRid = decodeSegment(datasetSegment);
      const bytes = await read(request, 4096);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body: unknown;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      const { name, transactionRid } = parseCreateBranchRequest(body);
      const resource = await dataset(resolver, datasetRid);
      if (!canWrite(resource)) throw permission('CreateBranchPermissionDenied', { datasetRid, branchName: name });
      let anchor: DatasetAnchor | null = null;
      let table = 'files';
      if (transactionRid !== undefined) {
        const pin = resource.transactions.get(transactionRid);
        if (pin && await resolver.read(resource, undefined, transactionRid).catch(error => denyHidden(error, true))) {
          anchor = pin.managed ? pin.managed.anchor : { transactionRid, basisCid: pin.basisCid, table: pin.table };
          table = pin.table;
        } else {
          const draft = await find(resource, transactionRid, resolver);
          if (draft) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'TransactionNotCommitted', {
              datasetRid, transactionRid, transactionStatus: draft.transaction.status,
            });
          }
          throw transactionMissing(datasetRid, transactionRid);
        }
      }
      const result = await rpc(() => coordinator(datasetRid).createBranch({
        name,
        initialTransactionRid: transactionRid ?? null,
        anchor,
        table,
        createdTime: now().toISOString(),
      }, [...resource.staticBranches]));
      if (result === 'exists') {
        throw new StoreError(409, 'CONFLICT', 'BranchAlreadyExists', { datasetRid, branchName: name });
      }
      return Response.json(transactionRid !== undefined ? { name, transactionRid } : { name });
    },

    async deleteBranch(datasetSegment: string, branchSegment: string, url: URL, resolver: DatasetResolver) {
      if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      const datasetRid = decodeSegment(datasetSegment);
      const branchName = checkedBranch(decodeSegment(branchSegment))!;
      const resource = await dataset(resolver, datasetRid);
      if (!canWrite(resource)) throw permission('DeleteBranchPermissionDenied', { datasetRid, branchName });
      if (branchName === resource.defaultBranch) {
        throw permission('DeleteBranchPermissionDenied', { datasetRid, branchName });
      }
      const result = await rpc(() => coordinator(datasetRid).deleteBranch(branchName, [...resource.staticBranches]));
      if (result === 'open') throw alreadyOpen(datasetRid, branchName);
      if (result === 'missing') throw notFound('BranchNotFound', { datasetRid, branchName });
      return new Response(null, { status: 204 });
    },

    async get(resource: DatasetResource, rid: string, resolver: DatasetResolver): Promise<Transaction | undefined> {
      const record = await find(resource, rid, resolver);
      return record?.transaction.status === 'COMMITTED' ? undefined : record?.transaction;
    },

    async create(datasetSegment: string, request: Request, url: URL, resolver: DatasetResolver, read: ReadBody, now: () => Date) {
      const datasetRid = decodeSegment(datasetSegment);
      const branchName = checkedBranch(url.searchParams.get('branchName'));
      if (!supportsReadQuery(url, ['branchName'])) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      const resource = await dataset(resolver, datasetRid);
      const branch = branchName ?? resource.defaultBranch;
      await requireBranch(resource, branch, resolver);
      if (!canWrite(resource)) throw permission('CreateTransactionPermissionDenied', { datasetRid });
      const bytes = await read(request, 4096);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body: unknown;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      const { transactionType } = parseCreateTransactionRequest(datasetRid, body);
      const transaction = {
        rid: generatedTransactionRid(),
        transactionType, status: 'OPEN' as const, createdTime: now().toISOString(),
      };
      const result = await rpc(() => coordinator(datasetRid).create({
        branch, owner: actor(datasetRid), predecessor: predecessor(resource, branch), transaction,
      }));
      if (result === 'open') throw alreadyOpen(datasetRid, branch);
      if (result === 'conflict') throw conflict(datasetRid);
      return Response.json(result);
    },

    async close(route: RegExpExecArray, url: URL, resolver: DatasetResolver, now: () => Date) {
      const datasetRid = decodeSegment(route[1]);
      const rid = decodeSegment(route[2]);
      const commit = route[3] === 'commit';
      if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      const resource = await dataset(resolver, datasetRid);
      const record = await openRecord(resource, rid, resolver,
        commit ? 'CommitTransactionPermissionDenied' : 'AbortTransactionPermissionDenied');
      const owner = actor(datasetRid);
      if (!commit) {
        const result = await rpc(() => coordinator(datasetRid).abort(rid, owner, now().toISOString()));
        if (!result) throw transactionMissing(datasetRid, rid);
        if (typeof result === 'string') throw notOpen(datasetRid, rid, result);
        return Response.json(result);
      }
      const base = currentPredecessor(resource, record);
      if (record.transaction.transactionType !== 'SNAPSHOT' && base.parentTransactionRid !== null) {
        await datasetFileView(resolver, resource, base.parentTransactionRid);
      }
      let basisCid = record.draft?.basisCid;
      if (basisCid) {
        await cars.load(datasetRid, rid, basisCid);
      } else {
        basisCid = await cars.save(datasetRid, rid, predecessorTable(base), []);
      }
      const draft = { ...base, basisCid };
      const result = await rpc(() => coordinator(datasetRid).save(rid, owner, record.draft?.basisCid ?? null, draft, now().toISOString()));
      if (!result) throw transactionMissing(datasetRid, rid);
      if (result === 'conflict') throw conflict(datasetRid);
      if (result === 'staged') throw datasetTransactionUnavailable();
      if (typeof result === 'string') throw notOpen(datasetRid, rid, result);
      return Response.json(result);
    },

    async stage(operation: FileChangeRequest, request: Request, url: URL, openResolver: () => DatasetResolver,
      read: ReadBody, now: () => Date, charge: (bytes: number) => Promise<void>,
    ) {
      const datasetRid = decodeSegment(operation.dataset);
      const filePath = decodeSegment(operation.file);
      const upload = operation.mode === 'upload';
      const rid = url.searchParams.get('transactionRid');
      const branch = checkedBranch(url.searchParams.get('branchName'));
      const type = url.searchParams.get('transactionType');
      const invalidCombination = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: upload ? ['branchName?, transactionType?', 'transactionRid, branchName?, transactionType?']
          : ['branchName?', 'transactionRid, branchName?'],
        providedParameters: [...url.searchParams.keys()],
      });
      if (!supportsReadQuery(url, upload ? ['transactionRid', 'branchName', 'transactionType'] : ['transactionRid', 'branchName'])) {
        throw invalidCombination();
      }
      if (!isDatasetFilePath(filePath)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFilePath', { filePath });
      const resolver = openResolver();
      const resource = await dataset(resolver, datasetRid);
      const operationName = upload ? 'UploadFilePermissionDenied' : 'DeleteFilePermissionDenied';
      if (!canWrite(resource)) {
        if ((await visibleBranches(resolver, resource).next()).done) throw notFound('DatasetNotFound', { datasetRid });
        throw permission(operationName, { datasetRid, filePath });
      }
      if (rid === null) {
        const implicitType = upload ? datasetTransactionTypes.find(value => value === (type ?? 'UPDATE')) : 'DELETE';
        if (!implicitType || (upload && implicitType === 'DELETE')) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionType', { datasetRid, transactionType: type });
        }
        return publishImplicit(resource, resolver, openResolver, branch ?? resource.defaultBranch, implicitType,
          { filePath, upload, request, read, now, charge });
      }
      let record = await openRecord(resource, rid, resolver, operationName);
      const transactionType = record.transaction.transactionType;
      if ((branch !== undefined && branch !== record.branch) || (type !== null && type !== transactionType)) throw invalidCombination();
      if ((transactionType === 'DELETE') === upload) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionType', { datasetRid, transactionRid: rid, transactionType });
      }
      const base = currentPredecessor(resource, record);
      const table = predecessorTable(base);
      await requireFileBase(resolver, resource, record.branch, base, rid, transactionType, filePath);
      const change = await readFileChange(upload, filePath, request, read, now().toISOString(), charge);
      const owner = actor(datasetRid);
      for (let attempt = 0; attempt < 4; attempt++) {
        const previous = record.draft?.basisCid;
        const snapshot = previous ? await cars.load(datasetRid, rid, previous) : undefined;
        const changes = snapshot ? snapshot.datasetFileChanges?.[table] : [];
        if (!changes) throw datasetTransactionUnavailable();
        if (changes.some(item => item.path === filePath)) {
          throw (upload ? duplicateFile(datasetRid, rid, filePath) : missingFile(datasetRid, record.branch, filePath));
        }
        const basisCid = await cars.save(datasetRid, rid, table, [...changes, change]);
        const result = await rpc(() => coordinator(datasetRid).save(rid, owner, previous ?? null, { ...base, basisCid }));
        if (result === 'staged') return fileChangeResponse(rid, change);
        if (!result) throw transactionMissing(datasetRid, rid);
        if (result !== 'conflict') throw notOpen(datasetRid, rid, typeof result === 'string' ? result : result.status);
        record = await openRecord(resource, rid, resolver, operationName);
        currentPredecessor(resource, record);
      }
      throw conflict(datasetRid);
    },
  };
}
