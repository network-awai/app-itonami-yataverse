import { createHash, randomUUID } from 'node:crypto';
import type { Transaction } from '@osdk/foundry.datasets';
import { isDatasetBranch, isDatasetTransactionRid, looksLikeDatasetResourceId } from '../../src/foundry-dataset-reference.mts';
import { StoreError } from '../../src/osdk/store.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, visibleBranches, type DatasetResource, type DatasetResolver,
} from './foundry-dataset-reads.mts';
import type { FoundryDatasetRevision } from './foundry-dataset-revision-do.mts';
import { datasetTransactionTypes } from './foundry-dataset-sql.mts';
import type { SnapshotReader } from './foundry-private-snapshots.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

export const DATASETS_WRITE_SCOPE = 'api:datasets-write';
export const datasetAbortRoute = /^\/api\/v2\/datasets\/([^/]+)\/transactions\/([^/]+)\/abort$/;

type Coordinator = Pick<FoundryDatasetRevision, 'create' | 'abort' | 'getTransaction'>;
type Namespace = { getByName(name: string): Coordinator };
type ReadBody = (source: Request, limit: number) => Promise<Uint8Array | null>;

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'DatasetTransactionUnavailable');

export function datasetTransactionWriter(namespace: Namespace | undefined, reader: SnapshotReader) {
  function actor(datasetRid: string) {
    return createHash('sha256').update(JSON.stringify([reader.ontologyRid, datasetRid, reader.subject, reader.clientId])).digest('hex');
  }
  function canWrite(resource: DatasetResource) {
    return resource.writers?.some(writer => writer.subject === reader.subject && writer.clientId === reader.clientId) ?? false;
  }
  function coordinator(datasetRid: string) {
    if (!namespace) throw unavailable();
    return namespace.getByName(JSON.stringify([reader.ontologyRid, datasetRid]));
  }
  async function rpc<T>(call: () => Promise<T>): Promise<T> {
    try { return await call(); }
    catch { throw unavailable(); }
  }

  async function get(resource: DatasetResource, rid: string, resolver: DatasetResolver): Promise<Transaction | undefined> {
    if (!canWrite(resource) || !isDatasetTransactionRid(rid)) return undefined;
    const record = await rpc(() => coordinator(resource.rid).getTransaction(rid, actor(resource.rid)));
    if (record && await resolver.read(resource, record.branch).catch(error => denyHidden(error, true))) {
      return record.transaction;
    }
  }

  return {
    get,
    async write(dataset: string, id: string | undefined, request: Request, url: URL, resolver: DatasetResolver,
      read: ReadBody, now: () => Date,
    ): Promise<Response> {
      const datasetRid = decodeSegment(dataset);
      const transactionRid = id === undefined ? undefined : decodeSegment(id);
      const branchName = url.searchParams.get('branchName') ?? undefined;
      if (transactionRid === undefined && branchName !== undefined &&
          (!isDatasetBranch(branchName) || looksLikeDatasetResourceId.test(branchName))) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName });
      }
      if (!supportsReadQuery(url, transactionRid === undefined ? ['branchName'] : [])) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      }
      const missing = () => notFound('DatasetNotFound', { datasetRid });
      const resource = readableDataset(resolver, datasetRid);
      if (!resource) throw missing();
      const branch = branchName ?? resource.defaultBranch;
      if (transactionRid === undefined) {
        const head = await resolver.read(resource, branch).catch(error => denyHidden(error, true));
        if (!head) {
          if ((await visibleBranches(resolver, resource).next()).done) throw missing();
          throw notFound('BranchNotFound', { datasetRid, branchName: branch });
        }
        if (!canWrite(resource)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'CreateTransactionPermissionDenied', { datasetRid });
        }
        const bytes = await read(request, 4096);
        if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
        let body: unknown;
        try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
        catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
        const input = body !== null && typeof body === 'object' && 'transactionType' in body ? body.transactionType : undefined;
        const transactionType = datasetTransactionTypes.find(type => input === type);
        if (!transactionType) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTransactionType', {
            datasetRid, transactionType: typeof input === 'string' ? input.slice(0, 64) : undefined,
          });
        }
        const transaction = {
          rid: 'ri.foundry.yataverse.transaction.' + randomUUID(),
          transactionType, status: 'OPEN' as const, createdTime: now().toISOString(),
        };
        const created = await rpc(() => coordinator(datasetRid).create({ branch, owner: actor(datasetRid), transaction }));
        if (!created) {
          throw new StoreError(409, 'CONFLICT', 'OpenTransactionAlreadyExists', { datasetRid, branchName: branch });
        }
        return Response.json(transaction);
      }

      if ((await visibleBranches(resolver, resource).next()).done) throw missing();
      const parameters = { datasetRid, transactionRid };
      const notOpen = (transactionStatus: Transaction['status']) =>
        new StoreError(400, 'INVALID_ARGUMENT', 'TransactionNotOpen', { ...parameters, transactionStatus });
      const pin = resource.transactions.get(transactionRid);
      const committed = pin && await resolver.read(resource, pin.branch, transactionRid).catch(error => denyHidden(error, true));
      if (committed) {
        if (!canWrite(resource)) throw new StoreError(403, 'PERMISSION_DENIED', 'AbortTransactionPermissionDenied', parameters);
        throw notOpen('COMMITTED');
      }
      const transaction = await get(resource, transactionRid, resolver);
      if (!transaction) throw notFound('TransactionNotFound', parameters);
      const result = await rpc(() => coordinator(datasetRid).abort(transactionRid, actor(datasetRid), now().toISOString()));
      if (!result) throw notFound('TransactionNotFound', parameters);
      if (result === 'ABORTED') throw notOpen(result);
      return Response.json(result);
    },
  };
}
