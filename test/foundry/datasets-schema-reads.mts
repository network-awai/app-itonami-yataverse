import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import avsc from 'avsc';
import { Branches, Datasets, Files, Transactions } from '@osdk/foundry.datasets';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { serializeSavedSql } from '../../src/foundry-saved-sql.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

const MISSING_DATASET_RID = 'ri.foundry.main.dataset.00000000-0000-0000-0000-000000000000';
const MISSING_TRANSACTION_RID = 'ri.foundry.main.transaction.00000000-0000-0000-0000-000000000000';

async function buildDeterministicParquetFixture(): Promise<Uint8Array> {
  const { Compression, Table, writeParquet, WriterPropertiesBuilder } = await import('parquet-wasm/node');
  const { bytes } = serializeSavedSql('ARROW', {
    columns: ['id', 'label', 'payload'],
    columnTypes: new Map([
      ['id', 'Int64'],
      ['label', 'Utf8'],
      ['payload', 'Binary'],
    ]),
    rows: [
      { id: 10n, label: 'pq-one', payload: Uint8Array.of(0xde, 0xad, 0xbe, 0xef) },
      { id: 20n, label: 'pq-two', payload: Uint8Array.of(0x01, 0x02) },
    ],
  });
  return writeParquet(
    Table.fromIPCStream(bytes),
    new WriterPropertiesBuilder().setCompression(Compression.SNAPPY).build(),
  );
}

async function buildDeterministicAvroFixture(): Promise<Uint8Array> {
  const avroSchema = avsc.Type.forSchema({
    type: 'record',
    name: 'Event',
    namespace: 'foundry.parity',
    fields: [
      { name: 'id', type: 'int' },
      { name: 'tag', type: 'string' },
      { name: 'active', type: 'boolean' },
    ],
  });
  const encoder = new avsc.streams.BlockEncoder(avroSchema, {
    codec: 'null',
    syncMarker: Buffer.alloc(16, 0x5a),
    writeHeader: 'always',
  });
  encoder.write({ id: 101, tag: 'avro-alpha', active: true });
  encoder.end({ id: 202, tag: 'avro-beta', active: false });
  const chunks: Buffer[] = [];
  for await (const chunk of encoder) chunks.push(chunk as Buffer);
  return new Uint8Array(Buffer.concat(chunks));
}

function createSchemaReadsObserver(base: string, transport: typeof fetch, folderTags: Map<string, string>) {
  const origin = new URL(base).origin;
  const datasetIds = new Map<string, string>();
  const transactionIds = new Map<string, string>();
  const versionIds = new Map<string, string>();
  const pageTokens = new Map<string, string>();
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;

  const tagDataset = (rid: string) => {
    if (rid === MISSING_DATASET_RID) return '<missing-ds>';
    let tag = datasetIds.get(rid);
    if (!tag) {
      tag = `ds${datasetIds.size + 1}`;
      datasetIds.set(rid, tag);
    }
    return tag;
  };

  const tagTransaction = (rid: string) => {
    if (rid === MISSING_TRANSACTION_RID) return '<missing-tx>';
    let tag = transactionIds.get(rid);
    if (!tag) {
      tag = `tx${transactionIds.size + 1}`;
      transactionIds.set(rid, tag);
    }
    return tag;
  };

  const tagVersion = (id: string) => {
    let tag = versionIds.get(id);
    if (!tag) {
      tag = `v${versionIds.size + 1}`;
      versionIds.set(id, tag);
    }
    return tag;
  };

  const tagPageToken = (token: string) => {
    let tag = pageTokens.get(token);
    if (!tag) {
      tag = `pt${pageTokens.size + 1}`;
      pageTokens.set(token, tag);
    }
    return tag;
  };

  const normalizeRidString = (value: string): string => {
    if (folderTags.has(value)) return folderTags.get(value)!;
    if (datasetIds.has(value)) return datasetIds.get(value)!;
    if (transactionIds.has(value)) return transactionIds.get(value)!;
    if (versionIds.has(value)) return versionIds.get(value)!;
    if (value === MISSING_DATASET_RID) return '<missing-ds>';
    if (value === MISSING_TRANSACTION_RID) return '<missing-tx>';
    return value;
  };

  const normalizePath = (pathname: string) =>
    pathname.split('/').map(segment => {
      try {
        const decoded = decodeURIComponent(segment);
        const normalized = normalizeRidString(decoded);
        return normalized === decoded ? segment : normalized;
      } catch {
        return segment;
      }
    }).join('/');

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()].map(([key, value]) => {
      if (key === 'pageToken') return [key, pageTokens.get(value) ?? value];
      if (key === 'versionId') return [key, versionIds.get(value) ?? value];
      return [key, normalizeRidString(value)];
    });
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      if (key === 'createdTime' || key === 'closedTime' || key === 'updatedTime') {
        assert.ok(Number.isFinite(Date.parse(value)), `invalid ISO timestamp for ${key}: ${value}`);
        return '<iso-time>';
      }
      if (key === 'nextPageToken') return tagPageToken(value);
      if (key === 'versionId') return tagVersion(value);
      if ((key === 'rid' || key === 'datasetRid') && value.startsWith('ri.foundry.') && value.includes('.dataset.')) {
        return tagDataset(value);
      }
      if ((key === 'rid' || key === 'transactionRid' || key === 'startTransactionRid' || key === 'endTransactionRid')
          && value.startsWith('ri.foundry.') && value.includes('.transaction.')) {
        return tagTransaction(value);
      }
      return normalizeRidString(value);
    }
    if (Array.isArray(value)) return value.map(item => normalizeValue(item));
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => [normalizeRidString(k), v] as const);
      entries.sort(([a], [b]) => a.localeCompare(b));
      const out: Record<string, unknown> = {};
      for (const [k, v] of entries) {
        if (k === 'errorInstanceId') {
          assert.equal(typeof v, 'string');
          assert.ok((v as string).length > 0);
          continue;
        }
        if (k === 'errorDescription') continue;
        out[k] = normalizeValue(v, k);
      }
      return out;
    }
    return value;
  };

  const observe: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input.clone() : input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, origin);
    const reqContentType = req.headers.get('content-type');
    let normalizedReqBody: unknown = null;
    if (req.method === 'POST' || req.method === 'PUT') {
      if (reqContentType?.toLowerCase().startsWith('application/octet-stream')) {
        normalizedReqBody = { binarySha256: digest(new Uint8Array(await req.arrayBuffer())) };
      } else {
        const text = await req.text();
        if (text) {
          try {
            normalizedReqBody = normalizeValue(JSON.parse(text));
          } catch {
            normalizedReqBody = { rawText: text };
          }
        }
      }
    }
    const authHeader = req.headers.get('authorization');
    const authKind = authHeader === null ? 'missing' : authHeader.startsWith('Bearer ') ? 'bearer' : 'other';

    const response = await transport(input, init);
    const copy = response.clone();
    calls++;
    counts[copy.status] = (counts[copy.status] ?? 0) + 1;
    const resContentType = copy.headers.get('content-type');
    let result: unknown;
    if (copy.status === 204) {
      assert.equal(await copy.text(), '');
      result = null;
    } else if (resContentType?.startsWith('application/json')) {
      const json = await copy.json();
      if (copy.ok) {
        result = normalizeValue(json);
      } else {
        assert.equal(typeof json.errorName, 'string', 'error response must carry errorName');
        assert.equal(typeof json.errorCode, 'string', 'error response must carry errorCode');
        if (typeof json.errorInstanceId === 'string') assert.ok(json.errorInstanceId.length > 0);
        result = {
          errorCode: json.errorCode,
          errorName: json.errorName,
          parameters: normalizeValue(json.parameters ?? {}),
        };
      }
    } else {
      const bytes = new Uint8Array(await copy.arrayBuffer());
      result = { binarySha256: digest(bytes), byteLength: bytes.byteLength };
    }

    observations.push(digest(JSON.stringify([
      req.method,
      normalizePath(url.pathname),
      normalizeSearch(url),
      authKind,
      normalizedReqBody,
      copy.status,
      resContentType,
      copy.headers.get('cache-control'),
      result,
    ])));
    return response;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

/**
 * Verifies the 6 Schema / Table / Transaction History operations across all 3 official @osdk/client versions
 * (2.95.0 / 2.96.0 / 2.105.0) + @osdk/foundry.datasets 2.90.0:
 *   Dataset: getSchema, getSchemaBatch, putSchema, readTable, transactions
 *   Branch:  transactions
 */
export async function assertDatasetsSchemaReadsClients(
  t: TestContext,
  base: string,
  token: string,
  transport: typeof fetch,
) {
  const parquetBytes = await buildDeterministicParquetFixture();
  const avroBytes = await buildDeterministicAvroFixture();
  const reference: string[] = [];

  for (let index = 0; index < implementations.length; index++) {
    const [version, specifier] = implementations[index];
    await t.test('Datasets v2 Schema/Table/History (6 ops) contract with OSDK ' + version, async sub => {
      const suffix = String(index + 201).padStart(12, '0');
      const folderA = `ri.compass.main.folder.55555555-5555-5555-5555-${suffix}`;
      const folderTags = new Map([[folderA, '<folderA>']]);

      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createSchemaReadsObserver(base, transport, folderTags);
      const platform = createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });
      const blob = (value: string | Uint8Array) => new Blob([value], { type: 'application/octet-stream' });

      const csvDs = await Datasets.create(platform, { name: 'csv-ledger', parentFolderRid: folderA });
      const pqDs = await Datasets.create(platform, { name: 'parquet-ledger', parentFolderRid: folderA });
      const avroDs = await Datasets.create(platform, { name: 'avro-ledger', parentFolderRid: folderA });

      const csvSchema: Parameters<typeof Datasets.putSchema>[2]['schema'] = {
        fieldSchemaList: [
          { name: 'id', type: 'LONG', nullable: false, customMetadata: { role: 'pk' } },
          { name: 'note', type: 'STRING', nullable: true },
          { name: 'active', type: 'BOOLEAN', nullable: false },
          { name: 'amount', type: 'DECIMAL', nullable: false, precision: 18, scale: 2 },
        ],
      };

      // 1. Empty branch & missing resource checks on getSchema / putSchema / readTable / transactions
      await assert.rejects(
        Datasets.getSchema(platform, csvDs.rid),
        { statusCode: 404, errorName: 'SchemaNotFound', parameters: { datasetRid: csvDs.rid, branchName: 'master' } },
      );
      await assert.rejects(
        Datasets.getSchema(platform, csvDs.rid, { branchName: 'missing' }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: csvDs.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.getSchema(platform, MISSING_DATASET_RID),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );
      await assert.rejects(
        Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, dataframeReader: 'CSV' }),
        { statusCode: 404, errorName: 'DatasetViewNotFound', parameters: { datasetRid: csvDs.rid, branch: 'master' } },
      );
      await assert.rejects(
        Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, branchName: 'missing' }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: csvDs.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.putSchema(platform, MISSING_DATASET_RID, { schema: csvSchema }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: [] }),
        { statusCode: 400, errorName: 'DatasetReadNotSupported', parameters: { datasetRid: csvDs.rid } },
      );
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { branchName: 'missing', format: 'ARROW', columns: [] }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: csvDs.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.readTable(platform, MISSING_DATASET_RID, { format: 'ARROW', columns: [] }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );
      assert.deepEqual(await Datasets.transactions(platform, csvDs.rid, { preview: true }), { data: [] });
      assert.deepEqual(await Branches.transactions(platform, csvDs.rid, 'master', { preview: true }), { data: [] });

      // 2. Upload CSV in two committed transactions + branch transaction + open/aborted transactions
      const tx1File = await Files.upload(platform, csvDs.rid, 'part-001.csv',
        blob('1,"hello, ""world""\nline2",true,12.50\n2,,false,-3.25\n'), { transactionType: 'APPEND' });
      const tx2File = await Files.upload(platform, csvDs.rid, 'part-002.csv',
        blob('9223372036854775807,max-long,true,99.99\n'), { transactionType: 'APPEND' });

      // ReadTable before schema registered -> DatasetReadNotSupported
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: [] }),
        { statusCode: 400, errorName: 'DatasetReadNotSupported' },
      );
      // getSchema before schema registered -> SchemaNotFound
      await assert.rejects(
        Datasets.getSchema(platform, csvDs.rid),
        { statusCode: 404, errorName: 'SchemaNotFound' },
      );

      // Register CSV schema on tx2 (head), idempotent re-put, and distinct DATASOURCE registration
      const regCsv = await Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, dataframeReader: 'CSV' });
      assert.equal(regCsv.branchName, 'master');
      assert.equal(regCsv.endTransactionRid, tx2File.transactionRid);
      assert.deepEqual(regCsv.schema, csvSchema);
      assert.deepEqual(await Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, dataframeReader: 'CSV' }), regCsv);

      const regDatasource = await Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, dataframeReader: 'DATASOURCE' });
      assert.notEqual(regDatasource.versionId, regCsv.versionId);
      assert.deepEqual(await Datasets.getSchema(platform, csvDs.rid), regDatasource);
      assert.deepEqual(await Datasets.getSchema(platform, csvDs.rid, { versionId: regCsv.versionId }), regCsv);
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: [] }),
        { statusCode: 400, errorName: 'DatasetReadNotSupported' },
      );

      // Re-register CSV as latest on tx2 and also register CSV on historical tx1
      assert.deepEqual(await Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, dataframeReader: 'CSV' }), regCsv);
      const regTx1 = await Datasets.putSchema(platform, csvDs.rid, {
        schema: csvSchema, dataframeReader: 'CSV', endTransactionRid: tx1File.transactionRid,
      });
      assert.equal(regTx1.endTransactionRid, tx1File.transactionRid);
      assert.deepEqual(await Datasets.getSchema(platform, csvDs.rid, { endTransactionRid: tx1File.transactionRid }), regTx1);

      // Invalid schema registration errors
      await assert.rejects(
        Datasets.putSchema(platform, csvDs.rid, {
          schema: { fieldSchemaList: [csvSchema.fieldSchemaList[0], csvSchema.fieldSchemaList[0]] },
        }),
        { statusCode: 400, errorName: 'InvalidSchema' },
      );
      const openTx = await Transactions.create(platform, csvDs.rid, { transactionType: 'UPDATE' });
      await assert.rejects(
        Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, endTransactionRid: openTx.rid }),
        { statusCode: 404, errorName: 'DatasetViewNotFound', parameters: { datasetRid: csvDs.rid, branch: 'master' } },
      );
      await Transactions.abort(platform, csvDs.rid, openTx.rid);

      // 3. ReadTable on CSV (ARROW + CSV + column projection + rowLimit + transaction range)
      const arrowAll = new Uint8Array(await (await Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: [] })).arrayBuffer());
      const decodedAll = decodeArrowIpcStream(arrowAll);
      assert.deepEqual(decodedAll.rows, [
        { id: 1, note: 'hello, "world"\nline2', active: true, amount: '12.50' },
        { id: 2, note: null, active: false, amount: '-3.25' },
        { id: '9223372036854775807', note: 'max-long', active: true, amount: '99.99' },
      ]);

      const arrowRange = new Uint8Array(await (await Datasets.readTable(platform, csvDs.rid, {
        startTransactionRid: tx2File.transactionRid,
        endTransactionRid: tx2File.transactionRid,
        format: 'ARROW',
        columns: ['id', 'amount'],
        rowLimit: 1,
      })).arrayBuffer());
      assert.deepEqual(decodeArrowIpcStream(arrowRange).rows, [{ id: '9223372036854775807', amount: '99.99' }]);

      const csvRes = await Datasets.readTable(platform, csvDs.rid, {
        endTransactionRid: tx1File.transactionRid,
        format: 'CSV',
        columns: ['id', 'note'],
        rowLimit: 1,
      });
      assert.equal(csvRes.headers.get('content-type'), 'text/csv; charset=utf-8');
      assert.match(await csvRes.text(), /"hello, ""world""\nline2"/);

      // ReadTable query validation errors
      const missingFormat = await authed(`/api/v2/datasets/${csvDs.rid}/readTable`, { method: 'GET' });
      assert.equal(missingFormat.status, 400);
      assert.equal((await missingFormat.json()).errorName, 'InvalidParameterCombination');
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: ['no_such_col'] }),
        { statusCode: 400, errorName: 'InvalidParameterCombination' },
      );
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: [], startTransactionRid: tx1File.transactionRid }),
        { statusCode: 400, errorName: 'InvalidParameterCombination' },
      );
      await assert.rejects(
        Datasets.readTable(platform, csvDs.rid, { format: 'ARROW', columns: [], endTransactionRid: MISSING_TRANSACTION_RID }),
        { statusCode: 404, errorName: 'SchemaNotFound' },
      );

      // 4. Parquet dataset upload + putSchema + readTable (ARROW + CSV + ColumnTypesNotSupported on BINARY)
      await Files.upload(platform, pqDs.rid, 'data.parquet', blob(parquetBytes));
      const pqSchema: Parameters<typeof Datasets.putSchema>[2]['schema'] = {
        fieldSchemaList: [
          { name: 'id', type: 'LONG', nullable: true },
          { name: 'label', type: 'STRING', nullable: true },
          { name: 'payload', type: 'BINARY', nullable: true },
        ],
      };
      const regPq = await Datasets.putSchema(platform, pqDs.rid, { schema: pqSchema, dataframeReader: 'PARQUET' });
      const pqArrow = decodeArrowIpcStream(new Uint8Array(await (await Datasets.readTable(platform, pqDs.rid, {
        format: 'ARROW', columns: [],
      })).arrayBuffer()));
      assert.deepEqual(pqArrow.rows, [
        { id: 10, label: 'pq-one', payload: Uint8Array.of(0xde, 0xad, 0xbe, 0xef) },
        { id: 20, label: 'pq-two', payload: Uint8Array.of(0x01, 0x02) },
      ]);
      const pqCsv = await (await Datasets.readTable(platform, pqDs.rid, { format: 'CSV', columns: ['id', 'label'], rowLimit: 1 })).text();
      assert.match(pqCsv, /10,pq-one/);
      await assert.rejects(
        Datasets.readTable(platform, pqDs.rid, { format: 'CSV', columns: ['payload'] }),
        { statusCode: 400, errorName: 'ColumnTypesNotSupported', parameters: { datasetRid: pqDs.rid } },
      );

      // 5. Avro dataset upload + putSchema + readTable (ARROW + CSV)
      await Files.upload(platform, avroDs.rid, 'events.avro', blob(avroBytes));
      const avroSchema: Parameters<typeof Datasets.putSchema>[2]['schema'] = {
        fieldSchemaList: [
          { name: 'id', type: 'INTEGER', nullable: false },
          { name: 'tag', type: 'STRING', nullable: false },
          { name: 'active', type: 'BOOLEAN', nullable: false },
        ],
      };
      const regAvro = await Datasets.putSchema(platform, avroDs.rid, { schema: avroSchema, dataframeReader: 'AVRO' });
      const avroArrow = decodeArrowIpcStream(new Uint8Array(await (await Datasets.readTable(platform, avroDs.rid, {
        format: 'ARROW', columns: [],
      })).arrayBuffer()));
      assert.deepEqual(avroArrow.rows, [
        { id: 101, tag: 'avro-alpha', active: true },
        { id: 202, tag: 'avro-beta', active: false },
      ]);
      const avroCsv = await (await Datasets.readTable(platform, avroDs.rid, { format: 'CSV', columns: ['tag'] })).text();
      assert.match(avroCsv, /avro-alpha/);

      // Malformed CSV triggers 500 ReadTableError on readTable
      const badCsvFile = await Files.upload(platform, csvDs.rid, 'bad.csv', blob('not-a-number,bad,maybe,nope\n'), { transactionType: 'SNAPSHOT' });
      await Datasets.putSchema(platform, csvDs.rid, { schema: csvSchema, dataframeReader: 'CSV' });
      const badRead = await authed(`/api/v2/datasets/${csvDs.rid}/readTable?format=ARROW`, { method: 'GET' });
      assert.equal(badRead.status, 500);
      assert.equal((await badRead.json()).errorName, 'ReadTableError');

      // 6. Datasets.getSchemaBatch (empty, multi-dataset, missing omitted, duplicate last-wins, invalid body)
      assert.deepEqual(await Datasets.getSchemaBatch(platform, []), { data: {} });
      const batch = await Datasets.getSchemaBatch(platform, [
        { datasetRid: csvDs.rid, endTransactionRid: tx1File.transactionRid },
        { datasetRid: csvDs.rid, endTransactionRid: tx2File.transactionRid, versionId: regDatasource.versionId },
        { datasetRid: pqDs.rid },
        { datasetRid: avroDs.rid, versionId: regAvro.versionId },
        { datasetRid: MISSING_DATASET_RID },
      ]);
      assert.deepEqual(batch.data, {
        [csvDs.rid]: regDatasource,
        [pqDs.rid]: regPq,
        [avroDs.rid]: regAvro,
      });
      await assert.rejects(
        Datasets.getSchemaBatch(platform, [{ datasetRid: 'not-a-rid' }]),
        { statusCode: 400, errorName: 'InvalidBatchRequest' },
      );

      // 7. Datasets.transactions & Branches.transactions (preview required, reverse chronological, pagination, caps)
      await Branches.create(platform, csvDs.rid, { name: 'lab' });
      assert.deepEqual(await Branches.transactions(platform, csvDs.rid, 'lab', { preview: true }), { data: [] });
      const labFile = await Files.upload(platform, csvDs.rid, 'lab.csv', blob('1,lab,true,1.00\n'), { branchName: 'lab' });

      // Missing preview / preview=false -> 400 PreviewModeRequired
      await assert.rejects(
        Datasets.transactions(platform, csvDs.rid),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Branches.transactions(platform, csvDs.rid, 'master', { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // Reverse chronological order across all branches (only COMMITTED: labFile, badCsvFile, tx2File, tx1File)
      const dsPage1 = await Datasets.transactions(platform, csvDs.rid, { preview: true, pageSize: 2 });
      assert.deepEqual(dsPage1.data.map(item => item.rid), [labFile.transactionRid, badCsvFile.transactionRid]);
      assert.ok(dsPage1.nextPageToken);
      const dsPage2 = await Datasets.transactions(platform, csvDs.rid, { preview: true, pageSize: 2, pageToken: dsPage1.nextPageToken });
      assert.deepEqual(dsPage2.data.map(item => item.rid), [tx2File.transactionRid, tx1File.transactionRid]);
      assert.equal(dsPage2.nextPageToken, undefined);

      // Branch-scoped transaction history
      const masterHistory = await Branches.transactions(platform, csvDs.rid, 'master', { preview: true, pageSize: 50 });
      assert.deepEqual(masterHistory.data.map(item => item.rid), [badCsvFile.transactionRid, tx2File.transactionRid, tx1File.transactionRid]);
      const labHistory = await Branches.transactions(platform, csvDs.rid, 'lab', { preview: true });
      assert.deepEqual(labHistory.data.map(item => item.rid), [labFile.transactionRid]);

      // Invalid pageSize, cross-endpoint pageToken, missing branch/dataset
      await assert.rejects(
        Branches.transactions(platform, csvDs.rid, 'master', { preview: true, pageSize: 51 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Branches.transactions(platform, csvDs.rid, 'master', { preview: true, pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Datasets.transactions(platform, csvDs.rid, { preview: true, pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Branches.transactions(platform, csvDs.rid, 'master', { preview: true, pageToken: dsPage1.nextPageToken }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        Branches.transactions(platform, csvDs.rid, 'missing', { preview: true }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: csvDs.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.transactions(platform, MISSING_DATASET_RID, { preview: true }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );

      // 8. Method validation (405) & Auth boundaries (401)
      for (const [method, path] of [
        ['GET', '/api/v2/datasets/getSchemaBatch'],
        ['POST', `/api/v2/datasets/${csvDs.rid}/getSchema`],
        ['POST', `/api/v2/datasets/${csvDs.rid}/putSchema`],
        ['POST', `/api/v2/datasets/${csvDs.rid}/readTable`],
        ['POST', `/api/v2/datasets/${csvDs.rid}/branches/master/transactions`],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      const missingAuth = await raw(`/api/v2/datasets/${csvDs.rid}/getSchema`, { method: 'GET' });
      assert.equal(missingAuth.status, 401);
      assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

      const badAuth = await raw('/api/v2/datasets/getSchemaBatch', {
        method: 'POST',
        headers: { authorization: 'Bearer invalid-token', 'content-type': 'application/json' },
        body: '[]',
      });
      assert.equal(badAuth.status, 401);
      assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');

      const result = summary();
      assert.ok(result.calls >= 65, `expected >= 65 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_DATASETS_OBSERVED ' + JSON.stringify({
        version,
        suite: 'datasets_schema_reads',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
