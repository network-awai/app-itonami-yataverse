import assert from 'node:assert/strict';
import type { createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { ARROW_IPC_MIME, decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';

type Platform = ReturnType<typeof createPlatformClient>;

export async function assertSavedSqlFormats(executor: Platform, reader: Platform, source: string) {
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
    if (serializationFormat === 'CSV') {
      assert.equal(result.headers.get('content-type'), 'text/csv; charset=utf-8');
      assert.equal(await result.text(), 'label,exact,amount,missing,empty\r\n"a,""b""",9007199254740993,1.20,,""\r\n');
    } else {
      assert.equal(result.headers.get('content-type'), ARROW_IPC_MIME);
      const table = decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer()));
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
