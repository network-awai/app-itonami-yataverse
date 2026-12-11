import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { isDatasetBranch, isDatasetRid, isDatasetTransactionRid } from '../../src/foundry-dataset-reference.mts';
import { datasetSqlTable, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { savedSqlFormat, serializeSavedSql, validateSavedSqlFormat } from '../../src/foundry-saved-sql.mts';
import { readTypedSqlValue } from '../../src/ontology-sql-map.mts';
import { SqlError } from '../../src/ontology-sql.mts';
import type { ScalarArrowType, SqlArrowType } from '../../src/ontology-sql-types.mts';
import { page } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetReferenceUuid, type foundryDatasetTables } from './foundry-dataset-sql.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

export const FOUNDRY_DATASETS = '/api/v2/datasets';
export const DATASETS_READ_SCOPE = 'api:datasets-read';
export const DATASET_SCHEMA_BATCH_PATH = FOUNDRY_DATASETS + '/getSchemaBatch';
export const DATASET_SCHEMA_BATCH_BODY_LIMIT = 2 * 1024 * 1024;
export const datasetReadRoute = /^\/api\/v2\/datasets\/([^/]+)(?:\/(getSchema|readTable|branches)(?:\/([^/]+))?)?$/;

type DatasetResolver = ReturnType<typeof foundryDatasetTables>;
type DatasetSnapshot = NonNullable<Awaited<ReturnType<DatasetResolver['read']>>>;

const maxSchemaBatchSize = 1_000;
const maxRows = 10_000;
const maxOutputBytes = 4 * 1024 * 1024;
const schemaTypes: Record<Exclude<ScalarArrowType, 'Null'>, DatasetFieldSchema['type']> = {
  Bool: 'BOOLEAN', Utf8: 'STRING', Int8: 'BYTE', Int16: 'SHORT', Int32: 'INTEGER', Int64: 'LONG',
  Float32: 'FLOAT', Float64: 'DOUBLE', Date32: 'DATE', TimestampMicrosecond: 'TIMESTAMP',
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

function decodeSegment(segment: string) {
  try { return decodeURIComponent(segment); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPathParameter'); }
}

function notFound(name: string, parameters: Record<string, string | undefined>) {
  return new StoreError(404, 'NOT_FOUND', name, parameters);
}

function denyHidden(failure: unknown, hideStorageDeny = false): undefined {
  if (failure instanceof StoreError && (failure.status === 403 || (hideStorageDeny && failure.status === 451))) return;
  throw failure;
}

function readableDataset(resolver: DatasetResolver, rid: string) {
  try { return isDatasetRid(rid) ? resolver.dataset(rid) : undefined; }
  catch (failure) { return denyHidden(failure); }
}

function datasetSchema(rid: string, selected: DatasetSnapshot, requestedVersion?: string) {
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

export async function readFoundryDatasetSchemaBatch(url: URL, body: Uint8Array, openResolver: () => DatasetResolver) {
  if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
  const requests = schemaBatchRequests(payload);
  const data: Record<string, NonNullable<ReturnType<typeof datasetSchema>>> = {};
  if (requests.size === 0) return Response.json({ data });
  const resolver = openResolver();
  for (const [rid, request] of requests) {
    const resource = readableDataset(resolver, rid);
    if (!resource) continue;
    const selected = await resolver.read(resource, request.branchName ?? resource.defaultBranch, request.endTransactionRid)
      .catch(failure => denyHidden(failure, true));
    if (!selected) continue;
    const schema = datasetSchema(rid, selected, request.versionId);
    if (schema) data[rid] = schema;
  }
  return Response.json({ data });
}

function tableResponse(datasetRid: string, dataset: DatasetTable, url: URL) {
  const format = savedSqlFormat(url.searchParams.get('format'));
  const types = datasetSqlTable(datasetRid, dataset).columnTypes!;
  const requested = url.searchParams.getAll('columns');
  // Generated SDKs repeat the key. Foundry's REST example uses a comma-separated value.
  const projection = !requested.length || (requested.length === 1 && requested[0] === '')
    ? dataset.columns.map(({ name }) => name)
    : requested.length === 1 && !types.has(requested[0]) ? requested[0].split(',') : requested;
  const rawLimit = url.searchParams.get('rowLimit');
  const rowLimit = rawLimit === null ? dataset.rows.length : Number(rawLimit);
  if (!format || (rawLimit !== null && (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(rowLimit)))
      || new Set(projection).size !== projection.length || projection.some(column => !types.has(column))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['format, columns?, rowLimit?'], providedParameters: [...url.searchParams.keys()],
    });
  }
  const count = Math.min(rowLimit, dataset.rows.length);
  if (count > maxRows) throw new StoreError(400, 'INVALID_ARGUMENT', 'ReadTableRowLimitExceeded', { datasetRid });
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
  route: RegExpExecArray, url: URL, reader: { subject: string; clientId?: string },
  resolver: DatasetResolver,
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
  if ((branchParameter !== undefined && !isDatasetBranch(branchParameter))
      || (transactionRid !== undefined && !isDatasetTransactionRid(transactionRid))
      || (startTransactionRid !== undefined && !isDatasetTransactionRid(startTransactionRid))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['branchName?, endTransactionRid?, startTransactionRid?'],
      providedParameters: [...url.searchParams.keys()],
    });
  }
  if (startTransactionRid !== undefined && startTransactionRid !== transactionRid) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['endTransactionRid', 'startTransactionRid and endTransactionRid selecting the same transaction'],
      providedParameters: [...url.searchParams.keys()],
    });
  }

  const resource = readableDataset(resolver, datasetRid);
  if (!resource) throw missingDataset();

  const branchName = branchParameter ?? resource.defaultBranch;
  const branchMissing = () => notFound('BranchNotFound', { ...parameters, branchName });
  const schemaMissing = () => notFound('SchemaNotFound', { ...parameters, branchName, transactionRid });
  const accessible = Array.from(resource.branches.keys()).sort();
  async function* visibleBranches() {
    for (const name of accessible) {
      const head = await resolver.read(resource, name).catch(failure => denyHidden(failure, true));
      if (head) yield { name, transactionRid: head.endTransactionRid };
    }
  }

  if (!operation || (operation === 'branches' && branchParameter === undefined)) {
    const branches = [];
    for await (const branch of visibleBranches()) {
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

  const selected = await resolver.read(resource, branchName, transactionRid).catch(failure => denyHidden(failure));
  if (!selected) {
    const { done } = await visibleBranches().next();
    if (done) throw missingDataset();
    if (operation === 'branches' || (operation === 'getSchema' && transactionRid === undefined)) {
      throw branchMissing();
    }
    throw schemaMissing();
  }
  if (operation === 'branches') return Response.json({ name: selected.branchName, transactionRid: selected.endTransactionRid });
  if (operation === 'readTable') return tableResponse(datasetRid, selected.table, url);

  const schema = datasetSchema(datasetRid, selected, url.searchParams.get('versionId') ?? undefined);
  if (!schema) throw schemaMissing();
  return Response.json(schema);
}
