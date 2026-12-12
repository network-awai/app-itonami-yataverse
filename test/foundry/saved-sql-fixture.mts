import assert from 'node:assert/strict';
import type { createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { ARROW_IPC_MIME, decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { FOUNDRY_SQL_BINARY_MIME } from '../../src/foundry-sql-media.mts';

type Platform = ReturnType<typeof createPlatformClient>;

export async function assertSavedSqlFormats(
  executor: Platform, reader: Platform, source: string,
  readWithAccept: (queryId: string, accept: string) => Promise<Response>,
) {
  const query = "SELECT 'a,\"b\"' AS label, 9007199254740993L AS exact, CAST(1.2 AS DECIMAL(5,2)) AS amount, NULL AS missing, '' AS empty " + source;
  for (const serializationFormat of [undefined, 'ARROW', 'CSV'] as const) {
    const submitted = await SqlQueries.execute(executor, {
      query, ...(serializationFormat === undefined ? {} : { serializationFormat }),
    });
    assert.equal(submitted.type, 'succeeded');
    const { queryId } = submitted;
    assert.equal((await SqlQueries.getStatus(reader, queryId)).type, 'succeeded');

    await SqlQueries.cancel(executor, queryId);
    const result = await SqlQueries.getResults(reader, queryId);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
    assert.match(result.headers.get('vary') ?? '', /\bAccept\b/i);
    const bytes = new Uint8Array(await result.arrayBuffer());
    const nativeType = serializationFormat === 'CSV' ? 'text/csv; charset=utf-8' : ARROW_IPC_MIME;
    const accepted = serializationFormat === 'CSV'
      ? 'text/csv; charset="UTF-8"; q=0.8, application/octet-stream; q=0.5'
      : ARROW_IPC_MIME;
    const native = await readWithAccept(queryId, accepted);
    assert.equal(native.status, 200);
    assert.equal(native.headers.get('content-type'), nativeType);
    assert.match(native.headers.get('vary') ?? '', /\bAccept\b/i);
    assert.deepEqual(new Uint8Array(await native.arrayBuffer()), bytes);
    if (serializationFormat === 'CSV') {
      assert.equal(new TextDecoder().decode(bytes), 'label,exact,amount,missing,empty\r\n"a,""b""",9007199254740993,1.20,,""\r\n');
    } else {
      const table = decodeArrowIpcStream(bytes);
      assert.deepEqual(table.rows, [{ label: 'a,"b"', exact: '9007199254740993', amount: '1.20', missing: null, empty: '' }]);
    }
  }

  await assert.rejects(SqlQueries.execute(executor, {
    query, serializationFormat: 'JSON' as never,
  }), { errorName: 'InvalidSerializationFormat' });
  await assert.rejects(SqlQueries.execute(executor, {
    query: 'SELECT ARRAY(1, 2) AS items ' + source, serializationFormat: 'CSV',
  }), { errorName: 'ColumnTypesNotSupported' });
}
