import { createHash } from 'node:crypto';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import type { GetDatasetSchemaResponse } from '@osdk/foundry.datasets';
import {
  DATASET_DATAFRAME_READERS, DATASET_SCHEMA_BODY_LIMIT, DATASET_SCHEMA_VERSION_PATTERN,
  datasetFileSqlType, datasetReferenceUuid, datasetScalarFields, parsePutDatasetSchemaRequest,
  validateDatasetSchemaPayload,
} from '../../src/foundry-dataset-schema.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetFileView } from './foundry-dataset-files.mts';
import {
  decodeSegment, denyHidden, notFound, readableDataset, visibleBranches, type DatasetResolver, type DatasetSnapshot,
} from './foundry-dataset-reads.mts';
import type { datasetTransactionWriter } from './foundry-dataset-transactions.mts';
import { supportsReadQuery } from './foundry-object-sets.mts';

export { datasetFileSqlType, datasetScalarFields };
export const datasetPutSchemaRoute = /^\/api\/v2\/datasets\/([^/]+)\/putSchema$/;
const envelopeType = 'yataverse+foundry-dataset-schema';
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'DatasetSchemaUnavailable');

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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
    if (versionId !== undefined && !DATASET_SCHEMA_VERSION_PATTERN.test(versionId)) return undefined;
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
      const dataframeReader = object(body) ? DATASET_DATAFRAME_READERS.find(reader => reader === body.dataframeReader) : undefined;
      if (!object(body) || !dataframeReader) throw unavailable();
      const response: GetDatasetSchemaResponse = {
        schema: validateDatasetSchemaPayload(body.schema), versionId: saved.versionId,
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

      const bytes = await read(request, DATASET_SCHEMA_BODY_LIMIT);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body: unknown;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      const { branchName, endTransactionRid, dataframeReader, schema } = parsePutDatasetSchemaRequest(body);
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
      if (payload.byteLength > DATASET_SCHEMA_BODY_LIMIT) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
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
