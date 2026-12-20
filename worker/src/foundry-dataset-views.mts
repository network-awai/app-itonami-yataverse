import { randomUUID } from 'node:crypto';
import type { DatasetSchema } from '@osdk/foundry.core/v2';
import { isValidDatasetBranchName } from '../../src/foundry-datasets.mts';
import {
  DATASET_VIEW_BODY_LIMIT, DEFAULT_VIEW_BRANCH, deduplicateViewBackingDatasets,
  parseAddPrimaryKeyRequest, parseBackingDatasetsMutationRequest, parseCreateViewRequest,
  removeViewBackingDatasets, validateViewPrimaryKeyAgainstSchemas,
  type DatasetViewRoute, type FoundryViewBackingDatasetWire, type FoundryViewWire,
} from '../../src/foundry-dataset-views.mts';
import { StoreError } from '../../src/osdk/store.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, resolveDatasetSchema, visibleBranches,
  type DatasetReader, type DatasetResolver,
} from './foundry-dataset-reads.mts';
import type { ManagedViewBranchRecord } from './foundry-dataset-revision-do.mts';
import type { DatasetSchemaRegistry } from './foundry-dataset-schemas.mts';
import type { datasetTransactionWriter } from './foundry-dataset-transactions.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

type ViewStorage = Pick<ReturnType<typeof datasetTransactionWriter>,
  'canWrite' | 'createCatalogDataset' | 'createViewBranch' | 'getViewBranch' | 'putViewBranch' | 'addViewPrimaryKey'>;
type ReadBody = (source: Request, limit: number) => Promise<Uint8Array | null>;

function viewNotFound(viewDatasetRid: string, branch: string) {
  return notFound('ViewNotFound', { viewDatasetRid, branch });
}

function invalidBackingDataset() {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidViewBackingDataset', {});
}

function formatViewWire(
  datasetRid: string,
  viewName: string,
  parentFolderRid: string,
  record: ManagedViewBranchRecord,
): FoundryViewWire {
  return {
    viewName,
    datasetRid,
    parentFolderRid,
    branch: record.branch,
    backingDatasets: record.backingDatasets.map(item => ({
      datasetRid: item.datasetRid,
      branch: item.branch ?? DEFAULT_VIEW_BRANCH,
      stopPropagatingMarkingIds: [...item.stopPropagatingMarkingIds],
    })),
    ...(record.primaryKey !== undefined ? { primaryKey: record.primaryKey } : {}),
  };
}

async function readJsonBody(request: Request, read: ReadBody): Promise<unknown> {
  const bytes = await read(request, DATASET_VIEW_BODY_LIMIT);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
}

async function resolveValidatedBackingDatasets(
  resolver: DatasetResolver,
  entries: readonly FoundryViewBackingDatasetWire[],
  selfViewRid?: string,
): Promise<FoundryViewBackingDatasetWire[]> {
  const resolved: FoundryViewBackingDatasetWire[] = [];
  for (const entry of entries) {
    if (selfViewRid !== undefined && entry.datasetRid === selfViewRid) {
      throw invalidBackingDataset();
    }
    const target = await readableDataset(resolver, entry.datasetRid);
    if (!target) throw invalidBackingDataset();
    const targetBranch = entry.branch ?? target.defaultBranch;
    const pin = target.branches.get(targetBranch);
    if (!pin) throw invalidBackingDataset();
    if (!('managedEmpty' in pin)) {
      const readable = await resolver.read(target, targetBranch).catch(error => denyHidden(error, true));
      if (!readable) throw invalidBackingDataset();
    }
    resolved.push({
      datasetRid: target.rid,
      branch: targetBranch,
      stopPropagatingMarkingIds: [...entry.stopPropagatingMarkingIds],
    });
  }
  return resolved;
}

async function collectBackingSchemas(
  resolver: DatasetResolver,
  entries: readonly FoundryViewBackingDatasetWire[],
  schemaRegistry?: Pick<DatasetSchemaRegistry, 'get'>,
): Promise<DatasetSchema[]> {
  const schemas: DatasetSchema[] = [];
  for (const entry of entries) {
    const target = await readableDataset(resolver, entry.datasetRid);
    if (!target) continue;
    const branch = entry.branch ?? target.defaultBranch;
    const selected = await resolver.read(target, branch).catch(error => denyHidden(error, true));
    if (!selected) continue;
    const resolved = await resolveDatasetSchema(target.rid, selected, undefined, schemaRegistry);
    if (resolved) schemas.push(resolved.schema);
  }
  return schemas;
}

export async function handleFoundryDatasetViews(
  route: DatasetViewRoute,
  request: Request,
  url: URL,
  reader: DatasetReader,
  resolver: DatasetResolver,
  storage: ViewStorage,
  read: ReadBody,
  now: () => Date,
  schemaRegistry?: Pick<DatasetSchemaRegistry, 'get'>,
): Promise<Response> {
  if (route.kind === 'view.create') {
    if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
    const parsed = parseCreateViewRequest(await readJsonBody(request, read));
    const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
    const resolvedBacking = deduplicateViewBackingDatasets(
      [],
      await resolveValidatedBackingDatasets(resolver, parsed.backingDatasets),
    );
    if (parsed.primaryKey !== undefined) {
      if (resolvedBacking.length === 0) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
      }
      const schemas = await collectBackingSchemas(resolver, resolvedBacking, schemaRegistry);
      validateViewPrimaryKeyAgainstSchemas(parsed.primaryKey, schemas);
    }

    const viewDatasetRid = 'ri.foundry.yataverse.dataset.' + randomUUID();
    const created = await storage.createCatalogDataset({
      rid: viewDatasetRid,
      name: parsed.viewName,
      parentFolderRid: parsed.parentFolderRid,
      defaultBranch: branch,
      owner: { subject: reader.subject, clientId: reader.clientId },
      createdTime: now().toISOString(),
      isView: true,
    });
    if (created === 'exists') {
      throw new StoreError(409, 'CONFLICT', 'ResourceNameAlreadyExists', {
        parentFolderRid: parsed.parentFolderRid,
        displayName: parsed.viewName,
      });
    }
    const branchRecord: ManagedViewBranchRecord = {
      branch,
      backingDatasets: resolvedBacking,
      ...(parsed.primaryKey !== undefined ? { primaryKey: parsed.primaryKey } : {}),
    };
    await storage.createViewBranch(viewDatasetRid, branchRecord);
    return Response.json(formatViewWire(viewDatasetRid, parsed.viewName, parsed.parentFolderRid, branchRecord));
  }

  const viewDatasetRid = decodeSegment(route.view);

  if (route.kind === 'view.get') {
    if (!supportsReadQuery(url, ['branch'])) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
    const rawBranch = url.searchParams.get('branch');
    if (rawBranch !== null && !isValidDatasetBranchName(rawBranch)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName: rawBranch });
    }
    const branch = rawBranch ?? DEFAULT_VIEW_BRANCH;
    const resource = await readableDataset(resolver, viewDatasetRid);
    if (!resource || !resource.isView) throw viewNotFound(viewDatasetRid, branch);
    const branchRecord = await storage.getViewBranch(viewDatasetRid, branch);
    if (!branchRecord) throw viewNotFound(viewDatasetRid, branch);
    const viewName = resource.path.slice(resource.path.lastIndexOf('/') + 1);
    return Response.json(formatViewWire(viewDatasetRid, viewName, resource.parentFolderRid, branchRecord));
  }

  if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
  const body = await readJsonBody(request, read);

  const requireWritableView = async (branch: string, permissionErrorName: string) => {
    const resource = await readableDataset(resolver, viewDatasetRid);
    if (!resource || !resource.isView) throw viewNotFound(viewDatasetRid, branch);
    if (!storage.canWrite(resource)) {
      if ((await visibleBranches(resolver, resource).next()).done) throw viewNotFound(viewDatasetRid, branch);
      throw new StoreError(403, 'PERMISSION_DENIED', permissionErrorName, { viewDatasetRid });
    }
    const branchRecord = await storage.getViewBranch(viewDatasetRid, branch);
    if (!branchRecord) throw viewNotFound(viewDatasetRid, branch);
    const viewName = resource.path.slice(resource.path.lastIndexOf('/') + 1);
    return { resource, branchRecord, viewName };
  };

  if (route.kind === 'view.addBackingDatasets') {
    const parsed = parseBackingDatasetsMutationRequest(body, true);
    const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
    const { resource, branchRecord, viewName } = await requireWritableView(branch, 'AddBackingDatasetsPermissionDenied');
    const resolvedIncoming = await resolveValidatedBackingDatasets(resolver, parsed.backingDatasets, viewDatasetRid);
    const merged = deduplicateViewBackingDatasets(branchRecord.backingDatasets, resolvedIncoming);
    if (branchRecord.primaryKey !== undefined) {
      const schemas = await collectBackingSchemas(resolver, merged, schemaRegistry);
      validateViewPrimaryKeyAgainstSchemas(branchRecord.primaryKey, schemas);
    }
    const updated: ManagedViewBranchRecord = { ...branchRecord, backingDatasets: merged };
    await storage.putViewBranch(viewDatasetRid, updated);
    return Response.json(formatViewWire(viewDatasetRid, viewName, resource.parentFolderRid, updated));
  }

  if (route.kind === 'view.replaceBackingDatasets') {
    const parsed = parseBackingDatasetsMutationRequest(body, true);
    const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
    const { resource, branchRecord, viewName } = await requireWritableView(branch, 'ReplaceBackingDatasetsPermissionDenied');
    const resolvedIncoming = await resolveValidatedBackingDatasets(resolver, parsed.backingDatasets, viewDatasetRid);
    const replaced = deduplicateViewBackingDatasets([], resolvedIncoming);
    if (branchRecord.primaryKey !== undefined) {
      if (replaced.length === 0) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
      }
      const schemas = await collectBackingSchemas(resolver, replaced, schemaRegistry);
      validateViewPrimaryKeyAgainstSchemas(branchRecord.primaryKey, schemas);
    }
    const updated: ManagedViewBranchRecord = { ...branchRecord, backingDatasets: replaced };
    await storage.putViewBranch(viewDatasetRid, updated);
    return Response.json(formatViewWire(viewDatasetRid, viewName, resource.parentFolderRid, updated));
  }

  if (route.kind === 'view.removeBackingDatasets') {
    const parsed = parseBackingDatasetsMutationRequest(body, false);
    const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
    const { resource, branchRecord, viewName } = await requireWritableView(branch, 'RemoveBackingDatasetsPermissionDenied');
    const remaining = removeViewBackingDatasets(branchRecord.backingDatasets, parsed.backingDatasets);
    const updated: ManagedViewBranchRecord = { ...branchRecord, backingDatasets: remaining };
    await storage.putViewBranch(viewDatasetRid, updated);
    return Response.json(formatViewWire(viewDatasetRid, viewName, resource.parentFolderRid, updated));
  }

  // view.addPrimaryKey
  const parsed = parseAddPrimaryKeyRequest(body);
  const branch = parsed.branch ?? DEFAULT_VIEW_BRANCH;
  const { resource, branchRecord, viewName } = await requireWritableView(branch, 'AddPrimaryKeyPermissionDenied');
  if (branchRecord.primaryKey !== undefined) {
    throw new StoreError(409, 'CONFLICT', 'ViewPrimaryKeyCannotBeModified', {});
  }
  if (branchRecord.backingDatasets.length === 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
  }
  const schemas = await collectBackingSchemas(resolver, branchRecord.backingDatasets, schemaRegistry);
  validateViewPrimaryKeyAgainstSchemas(parsed.primaryKey, schemas);
  const result = await storage.addViewPrimaryKey(viewDatasetRid, branch, parsed.primaryKey);
  if (result === 'missing') throw viewNotFound(viewDatasetRid, branch);
  if (result === 'exists') throw new StoreError(409, 'CONFLICT', 'ViewPrimaryKeyCannotBeModified', {});
  if (result === 'no_backing') throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyRequiresBackingDatasets', {});
  return Response.json(formatViewWire(viewDatasetRid, viewName, resource.parentFolderRid, result));
}
