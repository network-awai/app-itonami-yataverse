import { isDatasetBranch, isDatasetFilePath, isDatasetTransactionRid, looksLikeDatasetResourceId } from '../../src/foundry-dataset-reference.mts';
import { compareCodeUnits, type DatasetFileChange } from '../../src/ontology.mts';
import { page } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, visibleBranches,
  type DatasetReader, type DatasetResolver, type DatasetResource,
} from './foundry-dataset-reads.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

export const datasetFilesRoute = /^\/api\/v2\/datasets\/([^/]+)\/files(?:\/([^/]+)(\/content)?)?$/;

export type DatasetFileRange = { start: string; url: URL };

type FileVersion = Extract<DatasetFileChange, { bytes: Uint8Array }> & { transactionRid: string };

export function fileContentPermissionParameters(route: RegExpExecArray) {
  try { return { datasetRid: decodeSegment(route[1]), filePath: decodeSegment(route[2]) }; }
  catch { return undefined; }
}

function* transactionLineage(resource: DatasetResource, end: string) {
  const seen = new Set<string>();
  let current: string | null | undefined = end;
  while (current && !seen.has(current)) {
    const pin = resource.transactions.get(current);
    if (!pin) break;
    seen.add(current);
    yield { rid: current, pin };
    current = pin.parentTransactionRid;
  }
}

function invalidRange(url: URL) {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['branchName?', 'branchName?, endTransactionRid', 'branchName?, startTransactionRid, endTransactionRid'],
    providedParameters: [...url.searchParams.keys()],
  });
}

function fileHistoryUnavailable(datasetRid: string) {
  return new StoreError(503, 'UNAVAILABLE', 'DatasetFileHistoryUnavailable', { datasetRid });
}

function fileTransactions(resource: DatasetResource, end: string, range?: DatasetFileRange) {
  const start = range?.start;
  const contributing: string[] = [];
  let reset = false;
  for (const { rid, pin } of transactionLineage(resource, end)) {
    const type = pin.metadata?.fields.transactionType;
    if (!reset) {
      if (type === undefined && rid !== start) throw fileHistoryUnavailable(resource.rid);
      contributing.push(rid);
    }
    if (rid === start) return contributing.reverse();
    if (type === 'SNAPSHOT' || pin.parentTransactionRid === null) {
      if (start === undefined) return contributing.reverse();
      reset = true;
    }
  }
  if (range) throw invalidRange(range.url);
  throw fileHistoryUnavailable(resource.rid);
}

export async function datasetFileView(resolver: DatasetResolver, resource: DatasetResource, end: string,
  range?: DatasetFileRange,
) {
  const datasetRid = resource.rid;
  if (range && !await resolver.read(resource, undefined, range.start).catch(error => denyHidden(error, true))) {
    if ((await visibleBranches(resolver, resource).next()).done) throw notFound('DatasetNotFound', { datasetRid });
    throw notFound('TransactionNotFound', { datasetRid, transactionRid: range.start });
  }
  const versions = fileTransactions(resource, end, range);
  const files = new Map<string, FileVersion>();
  const bindings = [];
  for (const transactionRid of versions) {
    const input = await resolver.read(resource, undefined, transactionRid).catch(error => denyHidden(error, true));
    if (!input) {
      if ((await visibleBranches(resolver, resource).next()).done) throw notFound('DatasetNotFound', { datasetRid });
      throw notFound('TransactionNotFound', { datasetRid, transactionRid });
    }
    if (!input.fileChanges) throw fileHistoryUnavailable(datasetRid);
    const pin = resource.transactions.get(transactionRid)!;
    bindings.push([transactionRid, pin.basisCid, pin.table]);
    const type = pin.metadata?.fields.transactionType;
    for (const change of input.fileChanges) {
      const deleted = 'deleted' in change;
      if ((type !== undefined && (type === 'DELETE') !== deleted)
          || (type === 'APPEND' && files.has(change.path))) throw fileHistoryUnavailable(datasetRid);
      if (deleted) files.delete(change.path);
      else files.set(change.path, { ...change, transactionRid });
    }
  }
  return { files, bindings };
}

export async function readFoundryDatasetFiles(
  route: RegExpExecArray, url: URL, reader: DatasetReader, resolver: DatasetResolver,
) {
  const datasetRid = decodeSegment(route[1]);
  const path = route[2] === undefined ? undefined : decodeSegment(route[2]);
  const branchName = url.searchParams.get('branchName') ?? undefined;
  const start = url.searchParams.get('startTransactionRid') ?? undefined;
  const end = url.searchParams.get('endTransactionRid') ?? undefined;
  const selectKeys = ['branchName', 'startTransactionRid', 'endTransactionRid'];
  const query = new URL(url);
  if (path === undefined) {
    selectKeys.push('pageSize', 'pageToken', 'pathPrefix');
    if (query.searchParams.get('pathPrefix') === '' && query.searchParams.getAll('pathPrefix').length === 1) {
      query.searchParams.delete('pathPrefix');
    }
  }
  if (!supportsReadQuery(query, selectKeys)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
  if (branchName !== undefined && (!isDatasetBranch(branchName) || looksLikeDatasetResourceId.test(branchName))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName });
  }
  if ((start !== undefined && (!end || !isDatasetTransactionRid(start))) || (end !== undefined && !isDatasetTransactionRid(end))) {
    throw invalidRange(url);
  }
  if (path !== undefined && !isDatasetFilePath(path)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFilePath', { filePath: path });
  }

  const missing = () => notFound('DatasetNotFound', { datasetRid });
  const resource = await readableDataset(resolver, datasetRid);
  if (!resource) throw missing();
  const read = (branch?: string, transactionRid?: string) =>
    resolver.read(resource, branch, transactionRid).catch(failure => denyHidden(failure, true));
  const missingSelection = async (name: string, parameters: Record<string, string>) => {
    if ((await visibleBranches(resolver, resource).next()).done) throw missing();
    throw notFound(name, { datasetRid, ...parameters });
  };
  const defaultBranch = branchName ?? resource.defaultBranch;
  const branchPin = resource.branches.get(defaultBranch);
  const emptyBranch = Boolean(branchPin && 'managedEmpty' in branchPin);
  const needsHead = end === undefined || branchName !== undefined;
  const head = needsHead && !emptyBranch ? await read(defaultBranch) : undefined;
  if (needsHead && !emptyBranch && !head) return missingSelection('BranchNotFound', { branchName: defaultBranch });
  if (end === undefined && emptyBranch) {
    if (path !== undefined) {
      throw notFound('FileNotFoundOnBranch', { datasetRid, branchName: defaultBranch, path });
    }
    const prefix = url.searchParams.get('pathPrefix') ?? '';
    return Response.json(page([], url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
      ['datasetFiles', datasetRid, branchName, start, null, prefix, reader.subject, reader.clientId, []]));
  }
  const selected = end === undefined ? head! : await read(undefined, end);
  if (!selected) return missingSelection('TransactionNotFound', { transactionRid: end! });
  if (end !== undefined && branchName !== undefined &&
      (emptyBranch || !Array.from(transactionLineage(resource, head!.endTransactionRid)).some(entry => entry.rid === end))) throw invalidRange(url);

  const { files, bindings } = await datasetFileView(resolver, resource, selected.endTransactionRid,
    start === undefined ? undefined : { start, url });
  const metadata = ({ path, updatedTime, bytes, transactionRid }: FileVersion) =>
    ({ path, updatedTime, sizeBytes: String(bytes.byteLength), transactionRid });
  if (path !== undefined) {
    const file = files.get(path);
    if (!file) {
      if (end !== undefined) throw notFound('FileNotFoundOnTransactionRange',
        { datasetRid, startTransactionRid: start, endTransactionRid: end, path });
      throw notFound('FileNotFoundOnBranch', { datasetRid, branchName: defaultBranch, path });
    }
    return route[3]
      ? new Response(file.bytes, { headers: { 'content-type': 'application/octet-stream' } })
      : Response.json(metadata(file));
  }

  const prefix = url.searchParams.get('pathPrefix') ?? '';
  const exact = files.get(prefix);
  const matching = exact ? [exact] : [...files.values()]
    .filter(file => file.path.startsWith(prefix)).sort((left, right) => compareCodeUnits(left.path, right.path));
  return Response.json(page(matching.map(metadata), url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
    ['datasetFiles', datasetRid, branchName, start, selected.endTransactionRid, prefix, reader.subject, reader.clientId, bindings]));
}
