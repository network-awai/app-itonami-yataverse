import type { Transaction } from '@osdk/foundry.datasets';
import { checkDatasetBranchParam } from '../../src/foundry-datasets.mts';
import {
  DATASET_OPS_BODY_LIMIT, evaluateDatasetJobs, parseDatasetPageSize, parseGetDatasetJobsRequest,
  requireDatasetPreviewMode, selectDatasetHealthCheckReports, selectDatasetHealthChecks,
  selectDatasetSchedules, selectTransactionBuild, selectTransactionJob,
  type DatasetOpsRoute,
} from '../../src/foundry-dataset-ops.mts';
import { page } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, visibleBranches, visibleTransaction,
  type DatasetReader, type DatasetResolver, type DatasetResource,
} from './foundry-dataset-reads.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

type ReadBody = (source: Request, limit: number) => Promise<Uint8Array | null>;

async function requireVisibleBranch(
  resolver: DatasetResolver,
  resource: DatasetResource,
  branchName: string,
): Promise<void> {
  const pin = resource.branches.get(branchName);
  const emptyBranch = Boolean(pin && 'managedEmpty' in pin);
  if (!emptyBranch && !(await resolver.read(resource, branchName).catch(failure => denyHidden(failure, true)))) {
    if ((await visibleBranches(resolver, resource).next()).done) {
      throw notFound('DatasetNotFound', { datasetRid: resource.rid });
    }
    throw notFound('BranchNotFound', { datasetRid: resource.rid, branchName });
  }
}

export async function handleFoundryDatasetOps(
  route: DatasetOpsRoute,
  request: Request,
  url: URL,
  reader: DatasetReader,
  resolver: DatasetResolver,
  read: ReadBody,
  getDraft?: (resource: DatasetResource, rid: string, resolver: DatasetResolver) => Promise<Transaction | undefined>,
): Promise<Response> {
  switch (route.kind) {
    case 'dataset.getSchedules': {
      if (!supportsReadQuery(url, ['branchName', 'pageSize', 'pageToken'])) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      }
      const datasetRid = decodeSegment(route.dataset);
      const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
      const rawSize = parseDatasetPageSize(url);
      const resource = await readableDataset(resolver, datasetRid);
      if (!resource) throw notFound('DatasetNotFound', { datasetRid });
      const branchName = branchParam ?? resource.defaultBranch;
      await requireVisibleBranch(resolver, resource, branchName);
      const schedules = selectDatasetSchedules(resource.ops, branchName, resource.defaultBranch);
      return Response.json(page(schedules, rawSize, url.searchParams.get('pageToken'),
        ['datasetSchedules', datasetRid, branchName, reader.subject, reader.clientId, schedules]));
    }

    case 'dataset.jobs': {
      requireDatasetPreviewMode(url);
      if (!supportsReadQuery(url, ['branchName', 'pageSize', 'pageToken'])) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      }
      const datasetRid = decodeSegment(route.dataset);
      const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
      const rawSize = parseDatasetPageSize(url);
      const bytes = await read(request, DATASET_OPS_BODY_LIMIT);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body: unknown;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      const parsed = parseGetDatasetJobsRequest(body);
      const resource = await readableDataset(resolver, datasetRid);
      if (!resource) throw notFound('DatasetNotFound', { datasetRid });
      const branchName = branchParam ?? resource.defaultBranch;
      await requireVisibleBranch(resolver, resource, branchName);
      const jobs = evaluateDatasetJobs(resource.ops, branchName, resource.defaultBranch, parsed);
      return Response.json(page(jobs, rawSize, url.searchParams.get('pageToken'),
        ['datasetJobs', datasetRid, branchName, reader.subject, reader.clientId, parsed.normalized, jobs]));
    }

    case 'transaction.build':
    case 'transaction.job': {
      requireDatasetPreviewMode(url);
      if (!supportsReadQuery(url)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      }
      const datasetRid = decodeSegment(route.dataset);
      const transactionRid = decodeSegment(route.transaction);
      const resource = await readableDataset(resolver, datasetRid);
      if (!resource) throw notFound('DatasetNotFound', { datasetRid });
      const visible = await visibleTransaction(resolver, resource, transactionRid);
      const draft = visible ? undefined : await getDraft?.(resource, transactionRid, resolver);
      if (!visible && !draft) {
        if ((await visibleBranches(resolver, resource).next()).done) {
          throw notFound('DatasetNotFound', { datasetRid });
        }
        throw notFound('TransactionNotFound', { datasetRid, transactionRid });
      }
      const resultRid = route.kind === 'transaction.build'
        ? selectTransactionBuild(resource.ops, transactionRid)
        : selectTransactionJob(resource.ops, transactionRid);
      if (resultRid === undefined) return new Response(null, { status: 204 });
      return Response.json(resultRid);
    }

    case 'dataset.getHealthChecks':
    case 'dataset.getHealthCheckReports': {
      requireDatasetPreviewMode(url);
      if (!supportsReadQuery(url, ['branchName'])) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      }
      const datasetRid = decodeSegment(route.dataset);
      const branchParam = checkDatasetBranchParam(url.searchParams.get('branchName'));
      const resource = await readableDataset(resolver, datasetRid);
      if (!resource) throw notFound('DatasetNotFound', { datasetRid });
      const branchName = branchParam ?? resource.defaultBranch;
      await requireVisibleBranch(resolver, resource, branchName);
      if (route.kind === 'dataset.getHealthChecks') {
        return Response.json({
          data: selectDatasetHealthChecks(resource.ops, branchName, resource.defaultBranch),
        });
      }
      return Response.json({
        data: selectDatasetHealthCheckReports(resource.ops, branchName, resource.defaultBranch),
      });
    }
  }
}
