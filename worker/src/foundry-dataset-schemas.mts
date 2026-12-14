import { createHash } from 'node:crypto';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import type { DatasetFieldSchema, DatasetSchema } from '@osdk/foundry.core/v2';
import type { DataframeReader, GetDatasetSchemaResponse } from '@osdk/foundry.datasets';
import {
  isDatasetBranch, isDatasetTransactionRid, looksLikeDatasetResourceId,
} from '../../src/foundry-dataset-reference.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetReferenceUuid } from './foundry-dataset-sql.mts';
import { datasetFileView } from './foundry-dataset-files.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, visibleBranches, type DatasetResolver, type DatasetSnapshot,
} from './foundry-dataset-reads.mts';
import type { datasetTransactionWriter } from './foundry-dataset-transactions.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

export const datasetPutSchemaRoute = /^\/api\/v2\/datasets\/([^/]+)\/putSchema$/;
// Bound the unencrypted JSON so its compact JWE fits the SQLite KV 128 KiB value limit.
const schemaBodyLimit = 64 * 1024;
const envelopeType = 'yataverse+foundry-dataset-schema';
const versionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const readers = ['AVRO', 'CSV', 'PARQUET', 'DATASOURCE'] as const;
const fieldTypes: ReadonlySet<string> = new Set<DatasetFieldSchema['type']>([
  'ARRAY', 'BINARY', 'BOOLEAN', 'BYTE', 'DATE', 'DECIMAL', 'DOUBLE', 'FLOAT',
  'INTEGER', 'LONG', 'MAP', 'SHORT', 'STRING', 'STRUCT', 'TIMESTAMP',
]);
export const datasetScalarFields: Partial<Record<DatasetFieldSchema['type'], string>> = {
  STRING: 'string', BINARY: 'binary', BOOLEAN: 'boolean', BYTE: 'byte', SHORT: 'short', INTEGER: 'integer', LONG: 'long',
  FLOAT: 'float', DOUBLE: 'double', DATE: 'date', TIMESTAMP: 'timestamp',
};

export function datasetFileSqlType(field: DatasetFieldSchema, datasetRid: string): string {
  switch (field.type) {
    case 'DECIMAL': return `decimal(${field.precision ?? 10},${field.scale ?? 0})`;
    case 'ARRAY': return `array<${datasetFileSqlType(field.arraySubtype!, datasetRid)}>`;
    case 'MAP': return `map<${datasetFileSqlType(field.mapKeyType!, datasetRid)},${datasetFileSqlType(field.mapValueType!, datasetRid)}>`;
    case 'STRUCT':
      return `struct<${field.subSchemas!.map(child =>
        '`' + child.name!.replaceAll('`', '``') + '`:' + datasetFileSqlType(child, datasetRid)).join(',')}>`;
    default: {
      const type = datasetScalarFields[field.type];
      if (!type) throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
      return type;
    }
  }
}

const commonFields = new Set(['type', 'name', 'nullable', 'customMetadata', 'userDefinedTypeClass']);
const typeFields: Partial<Record<DatasetFieldSchema['type'], string[]>> = {
  ARRAY: ['arraySubtype'], DECIMAL: ['precision', 'scale'], MAP: ['mapKeyType', 'mapValueType'], STRUCT: ['subSchemas'],
};
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'DatasetSchemaUnavailable');
const invalid = (message: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSchema', { errorType: 'INVALID_SCHEMA', message });

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalJson(value: unknown, depth = 0): unknown {
  if (depth > 64) throw invalid('The schema contains too many levels of nesting.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw invalid('Schema numbers must be finite.');
  if (Array.isArray(value)) return value.map(entry => canonicalJson(entry, depth + 1));
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key], depth + 1)]));
  return value;
}

function fieldList(values: unknown): asserts values is DatasetFieldSchema[] {
  if (!Array.isArray(values)) throw invalid('A field list is required.');
  const names = new Set<string>();
  for (const field of values) {
    validateField(field, true);
    if (names.has(field.name!)) throw invalid('Each field in a struct must have a unique name.');
    names.add(field.name!);
  }
}

function validateField(value: unknown, named = false): asserts value is DatasetFieldSchema {
  if (!object(value) || typeof value.type !== 'string' || !fieldTypes.has(value.type)
      || typeof value.nullable !== 'boolean'
      || ((named || value.name !== undefined) && (typeof value.name !== 'string' || !value.name))
      || (value.customMetadata !== undefined && !object(value.customMetadata))
      || (value.userDefinedTypeClass !== undefined && typeof value.userDefinedTypeClass !== 'string')) {
    throw invalid('Each field must declare its type, nullability, and the name where required.');
  }
  const fields = typeFields[value.type as DatasetFieldSchema['type']];
  if (Object.keys(value).some(key => !commonFields.has(key) && !fields?.includes(key))) {
    throw invalid('A field declares attributes that do not apply to its type.');
  }
  switch (value.type) {
    case 'ARRAY':
      validateField(value.arraySubtype);
      break;
    case 'MAP':
      validateField(value.mapKeyType);
      validateField(value.mapValueType);
      if (value.mapKeyType.nullable) throw invalid('Map keys cannot be nullable.');
      break;
    case 'STRUCT':
      fieldList(value.subSchemas);
      break;
    case 'DECIMAL': {
      const { precision, scale } = value;
      if ((precision !== undefined && (typeof precision !== 'number' || !Number.isInteger(precision) || precision < 1 || precision > 38))
          || (scale !== undefined && (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 0
              || scale > (typeof precision === 'number' ? precision : 38)))) {
        throw invalid('DECIMAL precision and scale are out of range.');
      }
      break;
    }
  }
}

function schemaPayload(value: unknown): DatasetSchema {
  const body = canonicalJson(value);
  if (!object(body) || Object.keys(body).length !== 1) throw invalid('A dataset schema must contain fieldSchemaList.');
  fieldList(body.fieldSchemaList);
  return { fieldSchemaList: body.fieldSchemaList };
}

type SchemaStore = Pick<ReturnType<typeof datasetTransactionWriter>, 'canWrite' | 'getDatasetSchema' | 'putDatasetSchema'>;

function viewIdentity(selected: DatasetSnapshot) {
  return createHash('sha256').update(JSON.stringify([
    selected.branchName, selected.endTransactionRid, selected.basisCid, selected.tableName,
  ])).digest('hex');
}

export function datasetSchemaRegistry(ontology: string, encodedKey: unknown, storage: SchemaStore) {
  function key() {
    if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
    const bytes = base64url.decode(encodedKey);
    if (bytes.length !== 32 || base64url.encode(bytes) !== encodedKey) throw unavailable();
    return bytes;
  }

  async function registration(datasetRid: string, selected: DatasetSnapshot, versionId?: string) {
    if (versionId !== undefined && !versionPattern.test(versionId)) return undefined;
    const view = viewIdentity(selected);
    try {
      const saved = await storage.getDatasetSchema(datasetRid, view, versionId);
      if (!saved) return undefined;
      const { plaintext, protectedHeader } = await compactDecrypt(saved.envelope, key(), {
        keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
      });
      if (protectedHeader.typ !== envelopeType || protectedHeader.ontology !== ontology || protectedHeader.dataset !== datasetRid
          || protectedHeader.view !== view || protectedHeader.version !== saved.versionId) throw unavailable();
      const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
      const dataframeReader = object(body) ? readers.find(reader => reader === body.dataframeReader) : undefined;
      if (!object(body) || !dataframeReader) throw unavailable();
      const response: GetDatasetSchemaResponse = {
        schema: schemaPayload(body.schema), versionId: saved.versionId,
        branchName: selected.branchName, endTransactionRid: selected.endTransactionRid,
      };
      return { response, dataframeReader };
    } catch { throw unavailable(); }
  }

  return {
    registration,
    async get(datasetRid: string, selected: DatasetSnapshot, versionId?: string): Promise<GetDatasetSchemaResponse | undefined> {
      return (await registration(datasetRid, selected, versionId))?.response;
    },

    async put(segment: string, request: Request, url: URL, resolver: DatasetResolver,
      read: (request: Request, limit: number) => Promise<Uint8Array | null>, charge: (bytes: number) => Promise<void>,
    ) {
      const datasetRid = decodeSegment(segment);
      if (!supportsReadQuery(url)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameters');
      const resource = await readableDataset(resolver, datasetRid);
      const missing = () => notFound('DatasetNotFound', { datasetRid });
      if (!resource) throw missing();
      if (!storage.canWrite(resource)) {
        if ((await visibleBranches(resolver, resource).next()).done) throw missing();
        throw new StoreError(403, 'PERMISSION_DENIED', 'PutDatasetSchemaPermissionDenied', { datasetRid });
      }

      const bytes = await read(request, schemaBodyLimit);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body: unknown;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      if (!object(body) || Object.keys(body).some(key => !['branchName', 'endTransactionRid', 'dataframeReader', 'schema'].includes(key))) {
        throw invalid('The schema registration request is invalid.');
      }
      const { branchName, endTransactionRid } = body;
      if (branchName !== undefined && (!isDatasetBranch(branchName) || looksLikeDatasetResourceId.test(branchName))) {
        throw invalid('The branch name is invalid.');
      }
      if (endTransactionRid !== undefined && !isDatasetTransactionRid(endTransactionRid)) {
        throw invalid('The end transaction RID is invalid.');
      }
      const dataframeReader: DataframeReader | undefined = readers.find(reader => reader === (body.dataframeReader ?? 'PARQUET'));
      if (!dataframeReader || body.dataframeReader === null) throw invalid('The dataframe reader is unknown.');
      const schema = schemaPayload(body.schema);
      const branch = branchName ?? resource.defaultBranch;
      const head = resource.branches.get(branch);
      if (!head) {
        if ((await visibleBranches(resolver, resource).next()).done) throw missing();
        throw notFound('BranchNotFound', { datasetRid, branchName: branch });
      }
      const selected = await resolver.read(resource, branch, endTransactionRid).catch(error => denyHidden(error, true));
      const viewMissing = () => notFound('DatasetViewNotFound', { datasetRid, branch });
      if (!selected) {
        if ((await visibleBranches(resolver, resource).next()).done) throw missing();
        throw viewMissing();
      }
      if (!selected.table && !(await datasetFileView(resolver, resource, selected.endTransactionRid).catch(error => {
        if (error instanceof StoreError && error.status === 404) throw viewMissing();
        throw error;
      })).files.size) throw viewMissing();

      const view = viewIdentity(selected);
      const value = JSON.stringify({ schema, dataframeReader });
      const versionId = datasetReferenceUuid('schema-registration', datasetRid, view, value);
      const payload = new TextEncoder().encode(value);
      if (payload.byteLength > schemaBodyLimit) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      await charge(payload.byteLength);
      let result;
      try {
        const envelope = await new CompactEncrypt(payload).setProtectedHeader({
          alg: 'dir', enc: 'A256GCM', typ: envelopeType, ontology, dataset: datasetRid, view, version: versionId,
        }).encrypt(key());
        const expected = endTransactionRid === undefined ? {
          branch, transactionRid: selected.endTransactionRid,
          originalTransactionRid: 'managedEmpty' in head
            ? selected.endTransactionRid
            : head.managed?.anchor?.transactionRid ?? head.transactionRid,
        } : undefined;
        result = await storage.putDatasetSchema(datasetRid, view, { versionId, envelope }, expected);
      } catch { throw unavailable(); }
      if (result === 'conflict') throw viewMissing();
      return Response.json({ schema, versionId, branchName: branch, endTransactionRid: selected.endTransactionRid });
    },
  };
}

export type DatasetSchemaRegistry = ReturnType<typeof datasetSchemaRegistry>;
