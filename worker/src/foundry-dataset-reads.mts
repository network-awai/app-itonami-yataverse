import type { Transaction } from '@osdk/foundry.datasets';
import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { isDatasetBranch, isDatasetRid, isDatasetTransactionRid } from '../../src/foundry-dataset-reference.mts';
import { isValidDatasetBranchName } from '../../src/foundry-datasets.mts';
import { datasetSqlTable, datasetTableMaxRows, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { savedSqlFormat, serializeSavedSql, validateSavedSqlFormat, type SavedSqlFormat } from '../../src/foundry-saved-sql.mts';
import { readTypedSqlValue } from '../../src/ontology-sql-map.mts';
import { SqlError } from '../../src/ontology-sql.mts';
import type { ScalarArrowType, SqlArrowType } from '../../src/ontology-sql-types.mts';
import { page } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetReferenceUuid, type foundryDatasetTables } from './foundry-dataset-sql.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';
import type { DatasetSchemaRegistry } from './foundry-dataset-schemas.mts';

export const FOUNDRY_DATASETS = '/api/v2/datasets';
export const DATASETS_READ_SCOPE = 'api:datasets-read';
export const DATASET_SCHEMA_BATCH_PATH = FOUNDRY_DATASETS + '/getSchemaBatch';
export const DATASET_SCHEMA_BATCH_BODY_LIMIT = 2 * 1024 * 1024;
export const datasetReadRoute = /^\/api\/v2\/datasets\/([^/]+)(?:\/(getSchema|readTable|branches)(?:\/([^/]+))?)?$/;

const transactionRoute = /^\/api\/v2\/datasets\/([^/]+)\/transactions(?:\/([^/]+))?$/;
const branchHistoryRoute = /^\/api\/v2\/datasets\/([^/]+)\/branches\/([^/]+)\/transactions$/;

export type DatasetResolver = ReturnType<typeof foundryDatasetTables>;
export type DatasetResource = NonNullable<Awaited<ReturnType<DatasetResolver['dataset']>>>;
export type DatasetReader = { subject: string; clientId?: string };
export type DatasetSnapshot = NonNullable<Awaited<ReturnType<DatasetResolver['read']>>>;

const maxSchemaBatchSize = 1_000;
const maxOutputBytes = 4 * 1024 * 1024;
const schemaTypes: Record<Exclude<ScalarArrowType, 'Null'>, DatasetFieldSchema['type']> = {
  Bool: 'BOOLEAN', Utf8: 'STRING', Binary: 'BINARY', Int8: 'BYTE', Int16: 'SHORT', Int32: 'INTEGER', Int64: 'LONG',
  Float32: 'FLOAT', Float64: 'DOUBLE', Date32: 'DATE',
  // Dataset schema has one TIMESTAMP enum. Arrow table reads preserve the timezone bit.
  TimestampMicrosecond: 'TIMESTAMP', TimestampMicrosecondNTZ: 'TIMESTAMP',
};

function schemaField(type: SqlArrowType, name?: string, nullable = true): DatasetFieldSchema {
  const field = { name, nullable };
  if (type === 'Null') throw new StoreError(503, 'UNAVAILABLE', 'DatasetSqlCatalogUnavailable');
  if (typeof type === 'string') return { ...field, type: schemaTypes[type] };
  if (type.kind === 'Decimal') return { ...field, type: 'DECIMAL', precision: type.precision, scale: type.scale };
  if (type.kind === 'List') return { ...field, type: 'ARRAY', arraySubtype: schemaField(type.element) };
  if (type.kind === 'Struct') {
    return { ...field, type: 'STRUCT', subSchemas: type.fields.map(child => schemaField(child.type, child.name)) };
  }
  return { ...field, type: 'MAP', mapKeyType: schemaField(type.key, undefined, false), mapValueType: schemaField(type.value) };
}

export function decodeSegment(segment: string) {
  try { return decodeURIComponent(segment); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPathParameter'); }
}

export function notFound(name: string, parameters: Record<string, string | undefined>) {
  return new StoreError(404, 'NOT_FOUND', name, parameters);
}

export function denyHidden(failure: unknown, hideStorageDeny = false): undefined {
  if (failure instanceof StoreError && (failure.status === 403 || (hideStorageDeny && failure.status === 451))) return;
  throw failure;
}

export async function readableDataset(resolver: DatasetResolver, rid: string) {
  try { return isDatasetRid(rid) ? await resolver.dataset(rid) : undefined; }
  catch (failure) { return denyHidden(failure); }
}

export function datasetTransactionRoute(path: string) {
  const branch = branchHistoryRoute.exec(path);
  if (branch) return { kind: 'branch' as const, dataset: branch[1], branch: branch[2] };
  const transaction = transactionRoute.exec(path);
  if (transaction?.[2]) return { kind: 'transaction' as const, dataset: transaction[1], transaction: transaction[2] };
  return transaction ? { kind: 'dataset' as const, dataset: transaction[1] } : undefined;
}

export function datasetHistoryPermissionParameters(route: NonNullable<ReturnType<typeof datasetTransactionRoute>>) {
  if (route.kind !== 'branch') return undefined;
  try { return { datasetRid: decodeSegment(route.dataset), branchName: decodeSegment(route.branch) }; }
  catch { return undefined; }
}

export async function* visibleBranches(resolver: DatasetResolver, resource: DatasetResource) {
  for (const name of Array.from(resource.branches.keys()).sort()) {
    const pin = resource.branches.get(name)!;
    if ('managedEmpty' in pin) {
      yield { name };
      continue;
    }
    const head = await resolver.read(resource, name).catch(failure => denyHidden(failure, true));
    if (head) yield { name, transactionRid: head.endTransactionRid };
  }
}

async function visibleTransaction(resolver: DatasetResolver, resource: DatasetResource, rid: string) {
  const pin = resource.transactions.get(rid);
  if (!pin?.metadata) return undefined;
  const selected = await resolver.read(resource, pin.branch, rid).catch(failure => denyHidden(failure, true));
  if (selected) return {
    createdNanos: pin.metadata.createdNanos,
    transaction: { rid, status: 'COMMITTED' as const, ...pin.metadata.fields },
  };
}

export async function readFoundryDatasetTransactions(
  route: NonNullable<ReturnType<typeof datasetTransactionRoute>>, url: URL,
  reader: DatasetReader, resolver: DatasetResolver,
  getDraft?: (resource: DatasetResource, rid: string, resolver: DatasetResolver) => Promise<Transaction | undefined>,
) {
  const datasetRid = decodeSegment(route.dataset);
  const listing = route.kind !== 'transaction';
  if (listing && (url.searchParams.get('preview') !== 'true' || url.searchParams.getAll('preview').length !== 1)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  }
  if (!supportsReadQuery(url, listing ? ['pageSize', 'pageToken'] : [])) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
  }

  const missing = () => notFound('DatasetNotFound', { datasetRid });
  const resource = await readableDataset(resolver, datasetRid);
  if (!resource) throw missing();
  if (route.kind === 'transaction') {
    const transactionRid = decodeSegment(route.transaction);
    const result = await visibleTransaction(resolver, resource, transactionRid);
    if (result) return Response.json(result.transaction);
    const draft = await getDraft?.(resource, transactionRid, resolver);
    if (draft) return Response.json(draft);
    if ((await visibleBranches(resolver, resource).next()).done) throw missing();
    throw notFound('TransactionNotFound', { datasetRid, transactionRid });
  }

  const branchName = route.kind === 'branch' ? decodeSegment(route.branch) : undefined;
  const rawSize = url.searchParams.get('pageSize');
  if (rawSize !== null && (!/^\d+$/.test(rawSize) || (branchName !== undefined && Number(rawSize) > 50))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: rawSize });
  }
  const branchPin = branchName !== undefined ? resource.branches.get(branchName) : undefined;
  const emptyBranch = Boolean(branchPin && 'managedEmpty' in branchPin);
  if (branchName !== undefined && !emptyBranch &&
      !(await resolver.read(resource, branchName).catch(failure => denyHidden(failure, true)))) {
    if ((await visibleBranches(resolver, resource).next()).done) throw missing();
    throw notFound('BranchNotFound', { datasetRid, branchName });
  }

  const entries: NonNullable<Awaited<ReturnType<typeof visibleTransaction>>>[] = [];
  for (const [rid, pin] of resource.transactions) {
    if (branchName !== undefined && pin.branch !== branchName) continue;
    const entry = await visibleTransaction(resolver, resource, rid);
    if (entry) entries.push(entry);
  }
  if (branchName === undefined && !entries.length && (await visibleBranches(resolver, resource).next()).done) throw missing();
  entries.sort((left, right) => left.createdNanos > right.createdNanos ? -1
    : left.createdNanos < right.createdNanos ? 1 : left.transaction.rid.localeCompare(right.transaction.rid, 'en'));
  const transactions = entries.map(entry => entry.transaction);
  const size = rawSize ?? (branchName !== undefined ? 20 : undefined);
  return Response.json(page(transactions, size, url.searchParams.get('pageToken'),
    ['datasetTransactions', datasetRid, branchName, reader.subject, reader.clientId, transactions]));
}

async function datasetSchema(rid: string, selected: DatasetSnapshot, requestedVersion?: string,
  registry?: Pick<DatasetSchemaRegistry, 'get'>,
) {
  const registered = await registry?.get(rid, selected, requestedVersion);
  if (registered) return registered;
  if (!selected.table) return undefined;
  const types = datasetSqlTable(rid, selected.table).columnTypes!;
  const schema = { fieldSchemaList: selected.table.columns.map(({ name }) => schemaField(types.get(name)!, name)) };
  const versionId = datasetReferenceUuid('schema', rid, JSON.stringify(schema));
  if (requestedVersion !== undefined && requestedVersion !== versionId) return undefined;
  return { branchName: selected.branchName, endTransactionRid: selected.endTransactionRid, schema, versionId };
}

function schemaBatchRequests(body: unknown) {
  const invalid = (parameter: string): never => {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', { parameter, maximumBatchSize: maxSchemaBatchSize });
  };
  if (!Array.isArray(body) || body.length > maxSchemaBatchSize) return invalid('body');
  const requests = new Map<string, { branchName?: string; endTransactionRid?: string; versionId?: string }>();
  for (const [index, value] of body.entries()) {
    const parameter = 'body[' + index + ']';
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(parameter);
    const { datasetRid, branchName, endTransactionRid, versionId, ...unknownFields } = value as Record<string, unknown>;
    if (Object.keys(unknownFields).length) return invalid(parameter);
    if (!isDatasetRid(datasetRid)) return invalid(parameter + '.datasetRid');
    if (branchName !== undefined && !isDatasetBranch(branchName)) return invalid(parameter + '.branchName');
    if (endTransactionRid !== undefined && !isDatasetTransactionRid(endTransactionRid)) return invalid(parameter + '.endTransactionRid');
    if (versionId !== undefined && (typeof versionId !== 'string' || !versionId.length)) return invalid(parameter + '.versionId');
    // The response has one slot per RID. Use the last requested selection, even if it is not visible.
    requests.set(datasetRid, { branchName, endTransactionRid, versionId });
  }
  return requests;
}

export async function readFoundryDatasetSchemaBatch(url: URL, body: Uint8Array, openResolver: () => DatasetResolver,
  schemaRegistry?: Pick<DatasetSchemaRegistry, 'get'>,
) {
  if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
  const requests = schemaBatchRequests(payload);
  const data: Record<string, NonNullable<Awaited<ReturnType<typeof datasetSchema>>>> = {};
  if (requests.size === 0) return Response.json({ data });
  const resolver = openResolver();
  for (const [rid, request] of requests) {
    const resource = await readableDataset(resolver, rid);
    if (!resource) continue;
    const selected = await resolver.read(resource, request.branchName ?? resource.defaultBranch, request.endTransactionRid)
      .catch(failure => denyHidden(failure, true));
    if (!selected) continue;
    const schema = await datasetSchema(rid, selected, request.versionId, schemaRegistry);
    if (schema) data[rid] = schema;
  }
  return Response.json({ data });
}

function invalidTableSelection(url: URL) {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['format, columns?, rowLimit?'], providedParameters: [...url.searchParams.keys()],
  });
}

function rowLimit(url: URL) {
  const raw = url.searchParams.get('rowLimit');
  if (raw === null) return undefined;
  const limit = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(limit)) throw invalidTableSelection(url);
  return limit;
}

function invalidTableRange(url: URL) {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['endTransactionRid', 'startTransactionRid and endTransactionRid selecting a supported transaction range'],
    providedParameters: [...url.searchParams.keys()],
  });
}

function tableResponse(datasetRid: string, dataset: DatasetTable, url: URL, format: SavedSqlFormat, limit?: number) {
  const types = datasetSqlTable(datasetRid, dataset).columnTypes!;
  const requested = url.searchParams.getAll('columns');
  // Generated SDKs repeat the key. Foundry's REST example uses a comma-separated value.
  const projection = !requested.length || (requested.length === 1 && requested[0] === '')
    ? dataset.columns.map(({ name }) => name)
    : requested.length === 1 && !types.has(requested[0]) ? requested[0].split(',') : requested;
  if (new Set(projection).size !== projection.length || projection.some(column => !types.has(column))) {
    throw invalidTableSelection(url);
  }
  const count = Math.min(limit ?? dataset.rows.length, dataset.rows.length);
  if (count > datasetTableMaxRows) throw new StoreError(400, 'INVALID_ARGUMENT', 'ReadTableRowLimitExceeded', { datasetRid });
  const columnTypes = new Map(projection.map(column => [column, types.get(column)!]));
  try {
    const result = { columns: projection, columnTypes, rows: [] as Record<string, unknown>[] };
    validateSavedSqlFormat(format, result);
    for (const row of dataset.rows.slice(0, count)) {
      result.rows.push(Object.fromEntries(projection.map(column => [
        column, readTypedSqlValue(row[column], columnTypes.get(column), SqlError),
      ])));
    }
    const { bytes, contentType } = serializeSavedSql(format, result);
    if (bytes.byteLength > maxOutputBytes) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
    }
    return new Response(bytes, { headers: { 'content-type': contentType } });
  } catch (failure) {
    if (!(failure instanceof SqlError)) throw failure;
    if (failure.code === 'ColumnTypesNotSupported') {
      throw new StoreError(400, 'INVALID_ARGUMENT', failure.code, { datasetRid });
    }
    throw new StoreError(500, 'INTERNAL', 'ReadTableError', { datasetRid, message: 'Unable to encode the registered table' });
  }
}

export async function readFoundryDataset(
  route: RegExpExecArray, url: URL, reader: DatasetReader,
  resolver: DatasetResolver,
  schemaRegistry?: Pick<DatasetSchemaRegistry, 'get'>,
) {
  const datasetRid = decodeSegment(route[1]);
  const operation = route[2];
  const parameters = { datasetRid };
  const missingDataset = () => notFound('DatasetNotFound', parameters);
  const allowed = operation === 'getSchema' ? ['branchName', 'endTransactionRid', 'versionId']
    : operation === 'readTable' ? ['branchName', 'startTransactionRid', 'endTransactionRid', 'format', 'rowLimit']
    : operation === 'branches' && !route[3] ? ['pageToken', 'pageSize'] : [];
  const validationUrl = new URL(url);
  if (operation === 'readTable') validationUrl.searchParams.delete('columns');
  if (!supportsReadQuery(validationUrl, allowed)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');

  const branchParameter = route[3] ? decodeSegment(route[3]) : url.searchParams.get('branchName') ?? undefined;
  const transactionRid = url.searchParams.get('endTransactionRid') ?? undefined;
  const startTransactionRid = url.searchParams.get('startTransactionRid') ?? undefined;
  if (operation === 'branches' && route[3] && !isValidDatasetBranchName(branchParameter)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', { branchName: branchParameter });
  }
  if ((branchParameter !== undefined && !isDatasetBranch(branchParameter))
      || (transactionRid !== undefined && !isDatasetTransactionRid(transactionRid))
      || (startTransactionRid !== undefined && !isDatasetTransactionRid(startTransactionRid))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['branchName?, endTransactionRid?, startTransactionRid?'],
      providedParameters: [...url.searchParams.keys()],
    });
  }
  if (startTransactionRid !== undefined && transactionRid === undefined) throw invalidTableRange(url);

  const resource = await readableDataset(resolver, datasetRid);
  if (!resource) throw missingDataset();

  const branchName = branchParameter ?? resource.defaultBranch;
  const branchMissing = () => notFound('BranchNotFound', { ...parameters, branchName });
  const schemaMissing = () => notFound('SchemaNotFound', { ...parameters, branchName, transactionRid });
  if (!operation || (operation === 'branches' && branchParameter === undefined)) {
    const branches = [];
    for await (const branch of visibleBranches(resolver, resource)) {
      branches.push(branch);
      if (!operation) break;
    }
    if (!branches.length) throw missingDataset();
    if (!operation) {
      return Response.json({
        rid: datasetRid,
        name: resource.path.slice(resource.path.lastIndexOf('/') + 1), parentFolderRid: resource.parentFolderRid,
      });
    }
    return Response.json(page(branches, url.searchParams.get('pageSize'), url.searchParams.get('pageToken'),
      ['datasetBranches', datasetRid, reader.subject, reader.clientId, branches]));
  }

  if (operation === 'branches') {
    const pin = resource.branches.get(branchName);
    if (pin && 'managedEmpty' in pin) return Response.json({ name: branchName });
  }
  const selected = await resolver.read(resource, branchName, transactionRid).catch(failure => denyHidden(failure));
  if (!selected) {
    const { done } = await visibleBranches(resolver, resource).next();
    if (done) throw missingDataset();
    if (operation === 'branches' || (operation === 'getSchema' && transactionRid === undefined)) {
      throw branchMissing();
    }
    throw schemaMissing();
  }
  if (operation === 'branches') return Response.json({ name: selected.branchName, transactionRid: selected.endTransactionRid });
  if (operation === 'readTable') {
    const format = savedSqlFormat(url.searchParams.get('format'));
    if (!format) throw invalidTableSelection(url);
    const limit = rowLimit(url);
    const multiTransaction = startTransactionRid !== undefined && startTransactionRid !== transactionRid;
    let table = selected.table;
    if (!table || multiTransaction) {
      const files = await resolver.tableFromFiles(resource, selected,
        startTransactionRid === undefined ? undefined : { start: startTransactionRid, url });
      if (files) table = await files.decode(limit);
      else if (multiTransaction) throw invalidTableRange(url);
    }
    if (!table) throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
    return tableResponse(datasetRid, table, url, format, limit);
  }

  const schema = await datasetSchema(datasetRid, selected, url.searchParams.get('versionId') ?? undefined, schemaRegistry);
  if (!schema) throw schemaMissing();
  return Response.json(schema);
}
