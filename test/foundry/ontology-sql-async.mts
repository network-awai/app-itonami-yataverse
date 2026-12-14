import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { ARROW_IPC_MIME, decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { FOUNDRY_SQL_BINARY_MIME } from '../../src/foundry-sql-media.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const ASYNC_SQL_MEASUREMENT_ROWS = [
  { id: 'high', reading: '9223372036854775807', amount: '9007199254740993.125', observed: '2024-07-01T01:15:03.007005Z' },
  { id: 'low', reading: '-9223372036854775808', amount: '0.000', observed: '2024-01-15T00:00:00Z' },
  { id: 'same-ms', reading: '0', amount: '0.000', observed: '2024-07-01T01:15:03.007Z' },
] as const;

export const ASYNC_SQL_LAB_BRANCH = {
  rid: 'ri.branch.main.branch.11112222-3333-4444-5555-666677778888',
  modifies: [{ objectType: 'Measurement', primaryKey: 'same-ms', properties: { reading: '42' } }],
  creates: [{
    objectType: 'Measurement',
    primaryKey: 'lab-only',
    properties: { reading: '7', amount: '1.500', observed: '2024-07-02T00:00:00Z' },
  }],
};

export interface AsyncSqlGate {
  blockNext: () => { entered: Promise<void>; release: () => void };
}

function createObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const queryIds = new Map<string, string>();
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;
  let arrow = 0;
  let csv = 0;

  const tagQueryId = (id: string): string => {
    let tagged = queryIds.get(id);
    if (!tagged) {
      tagged = `q${queryIds.size + 1}`;
      queryIds.set(id, tagged);
    }
    return tagged;
  };

  const normalizePath = (pathname: string) =>
    pathname.replace(/^(\/api\/v2\/sqlQueries\/)([^/]+)(\/(?:getStatus|getResults|cancel))$/, (_, prefix, id, suffix) =>
      prefix + (queryIds.has(id) ? queryIds.get(id) : id) + suffix);

  const normalizeErrorMessage = (message: string) =>
    message.replace(/ \(available: [^)]+\)$/, ' (available: <tables>)');

  const normalizeJson = (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    if (typeof copy.queryId === 'string') copy.queryId = tagQueryId(copy.queryId);
    if (typeof copy.basisCid === 'string') copy.basisCid = '<basisCid>';
    if (typeof copy.errorMessage === 'string') copy.errorMessage = normalizeErrorMessage(copy.errorMessage);
    if (typeof copy.errorInstanceId === 'string') {
      assert.ok(copy.errorInstanceId.length > 0);
      delete copy.errorInstanceId;
    }
    if (copy.status && typeof copy.status === 'object' && !Array.isArray(copy.status)) {
      const nested = { ...(copy.status as Record<string, unknown>) };
      if (typeof nested.queryId === 'string') nested.queryId = tagQueryId(nested.queryId);
      if (typeof nested.errorMessage === 'string') nested.errorMessage = normalizeErrorMessage(nested.errorMessage);
      copy.status = nested;
    }
    return copy;
  };

  const observe: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input.clone() : input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, origin);
    const rawBody = req.method === 'POST' ? await req.text() : '';
    let parsedBody: unknown = rawBody || null;
    if (rawBody) {
      try {
        const parsed = JSON.parse(rawBody);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          delete parsed.ontologyIdentifier;
        }
        parsedBody = parsed;
      } catch {
        parsedBody = rawBody;
      }
    }
    const authHeader = req.headers.get('authorization');
    const authKind = authHeader === null ? 'missing' : authHeader.startsWith('Bearer ') ? 'bearer' : 'other';

    const response = await transport(input, init);
    const copy = response.clone();
    calls++;
    counts[copy.status] = (counts[copy.status] ?? 0) + 1;
    const contentType = copy.headers.get('content-type');
    let result: unknown;
    if (copy.status === 204) {
      assert.equal(await copy.text(), '');
      result = null;
    } else if (contentType?.startsWith('application/json')) {
      const json = await copy.json();
      if (copy.ok) {
        result = normalizeJson(json);
      } else {
        assert.equal(typeof json.errorName, 'string', 'error response must carry errorName');
        // Record any queryId allocated on failed execute so subsequent getStatus/getResults normalize it.
        if (typeof json.queryId === 'string') tagQueryId(json.queryId);
        result = {
          errorCode: json.errorCode,
          errorName: json.errorName,
          ...(typeof json.queryId === 'string' ? { queryId: tagQueryId(json.queryId) } : {}),
          ...(json.parameters && Object.keys(json.parameters).length
            ? { parameterKeys: Object.keys(json.parameters).sort() }
            : {}),
        };
      }
    } else {
      const bytes = new Uint8Array(await copy.arrayBuffer());
      if (contentType === 'text/csv; charset=utf-8' || (contentType === FOUNDRY_SQL_BINARY_MIME && bytes[0] !== 0xff)) {
        csv++;
      } else {
        arrow++;
      }
      result = digest(bytes);
    }

    observations.push(digest(JSON.stringify([
      req.method,
      normalizePath(url.pathname),
      url.search,
      authKind,
      parsedBody,
      copy.status,
      contentType,
      copy.headers.get('cache-control'),
      result,
    ])));
    return response;
  };

  return {
    observe,
    summary: () => ({ calls, arrow, csv, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

/**
 * Verifies ID 51-54 (execute, getStatus, getResults, cancel) across all 3 official
 * @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0) + @osdk/foundry.sqlqueries 2.90.0.
 */
export async function assertAsyncSqlClients(
  t: TestContext,
  base: string,
  ontology: string,
  token: string,
  transport: typeof fetch,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('Async SQL Queries v2 (ID 51-54) contract with OSDK ' + version, async sub => {
      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createObserver(base, transport);
      const platform = createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });

      // 1. Default ARROW multi-row execution -> getStatus -> getResults -> idempotent cancel
      const multi = await SqlQueries.execute(platform, {
        query: 'SELECT id, reading, amount, observed, reading > 0 AS positive FROM Measurement ORDER BY id',
      });
      assert.equal(multi.type, 'succeeded');
      const multiId = multi.queryId;
      assert.equal((await SqlQueries.getStatus(platform, multiId)).type, 'succeeded');

      const multiRes = await SqlQueries.getResults(platform, multiId);
      assert.equal(multiRes.status, 200);
      assert.equal(multiRes.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
      assert.equal(multiRes.headers.get('cache-control'), 'no-store');
      assert.match(multiRes.headers.get('vary') ?? '', /\bAccept\b/i);
      const multiBytes = new Uint8Array(await multiRes.arrayBuffer());
      const multiTable = decodeArrowIpcStream(multiBytes, { strictTypes: true });
      assert.deepEqual(multiTable.schema.map(field => field.type),
        ['Utf8', 'Int64', 'Decimal', 'TimestampMicrosecond', 'Bool']);
      assert.deepEqual(multiTable.rows, [
        { id: 'high', reading: '9223372036854775807', amount: '9007199254740993.125', observed: '2024-07-01T01:15:03.007005Z', positive: true },
        { id: 'low', reading: '-9223372036854775808', amount: '0.000', observed: '2024-01-15T00:00:00.000Z', positive: false },
        { id: 'same-ms', reading: 0, amount: '0.000', observed: '2024-07-01T01:15:03.007Z', positive: false },
      ]);

      // Native Arrow media negotiation + Yataverse ?format=json extension
      const nativeArrow = await authed(`/api/v2/sqlQueries/${multiId}/getResults`, {
        headers: { accept: ARROW_IPC_MIME },
      });
      assert.equal(nativeArrow.status, 200);
      assert.equal(nativeArrow.headers.get('content-type'), ARROW_IPC_MIME);
      assert.deepEqual(new Uint8Array(await nativeArrow.arrayBuffer()), multiBytes);

      const jsonRes = await authed(`/api/v2/sqlQueries/${multiId}/getResults?format=json`);
      assert.equal(jsonRes.status, 200);
      assert.equal((await jsonRes.json()).rowCount, 3);

      // Cancel on a completed query is a 204 no-op; status and results stay intact.
      const cancelResult = await SqlQueries.cancel(platform, multiId);
      assert.equal(cancelResult, undefined);
      assert.equal((await SqlQueries.getStatus(platform, multiId)).type, 'succeeded');
      const afterCancel = await SqlQueries.getResults(platform, multiId);
      assert.deepEqual(new Uint8Array(await afterCancel.arrayBuffer()), multiBytes);

      // 2. Empty result preserves declared Arrow schema
      const empty = await SqlQueries.execute(platform, {
        query: 'SELECT id, reading, amount, observed FROM Measurement WHERE FALSE',
        serializationFormat: 'ARROW',
      });
      assert.equal(empty.type, 'succeeded');
      const emptyTable = decodeArrowIpcStream(
        new Uint8Array(await (await SqlQueries.getResults(platform, empty.queryId)).arrayBuffer()),
        { strictTypes: true },
      );
      assert.deepEqual(emptyTable.schema.map(field => field.type), ['Utf8', 'Int64', 'Decimal', 'TimestampMicrosecond']);
      assert.deepEqual(emptyTable.rows, []);

      // 3. Complex Arrow types (List, Struct, Date32, Float32, Float64, NULL)
      const complex = await SqlQueries.execute(platform, {
        query: "SELECT 1 AS i, 9007199254740993L AS l, 1.5F AS f, 2.5D AS d, DATE '2024-07-01' AS dt, " +
          "ARRAY(1, NULL, 2) AS arr, STRUCT('ok' AS label, 3 AS n) AS st, NULL AS nil",
      });
      assert.equal(complex.type, 'succeeded');
      const complexTable = decodeArrowIpcStream(
        new Uint8Array(await (await SqlQueries.getResults(platform, complex.queryId)).arrayBuffer()),
        { strictTypes: true },
      );
      assert.deepEqual(complexTable.schema.map(field => field.type),
        ['Int32', 'Int64', 'Float32', 'Float64', 'Date32', 'List', 'Struct', 'Null']);
      assert.deepEqual(complexTable.rows, [{
        i: 1, l: '9007199254740993', f: 1.5, d: 2.5, dt: '2024-07-01',
        arr: [1, null, 2], st: { label: 'ok', n: 3 }, nil: null,
      }]);

      // 4. CSV serialization format + Accept negotiation
      const csvExec = await SqlQueries.execute(platform, {
        query: "SELECT id, reading FROM Measurement WHERE id = 'high'",
        serializationFormat: 'CSV',
      });
      assert.equal(csvExec.type, 'succeeded');
      const csvSdk = await SqlQueries.getResults(platform, csvExec.queryId);
      assert.equal(csvSdk.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
      assert.equal(await csvSdk.text(), 'id,reading\r\nhigh,9223372036854775807\r\n');
      const csvNative = await authed(`/api/v2/sqlQueries/${csvExec.queryId}/getResults`, {
        headers: { accept: 'text/csv; charset=utf-8' },
      });
      assert.equal(csvNative.status, 200);
      assert.equal(csvNative.headers.get('content-type'), 'text/csv; charset=utf-8');
      assert.equal(await csvNative.text(), 'id,reading\r\nhigh,9223372036854775807\r\n');

      // 5. fallbackBranchIds resolution and validation
      const labExec = await SqlQueries.execute(platform, {
        query: 'SELECT id, reading FROM Measurement ORDER BY id',
        fallbackBranchIds: ['missing-branch', 'lab'],
      });
      assert.equal(labExec.type, 'succeeded');
      const labRows = decodeArrowIpcStream(
        new Uint8Array(await (await SqlQueries.getResults(platform, labExec.queryId)).arrayBuffer()),
      ).rows;
      assert.deepEqual(labRows, [
        { id: 'high', reading: '9223372036854775807' },
        { id: 'lab-only', reading: 7 },
        { id: 'low', reading: '-9223372036854775808' },
        { id: 'same-ms', reading: 42 },
      ]);

      const fallbackMain = await SqlQueries.execute(platform, {
        query: "SELECT id, reading FROM Measurement WHERE id = 'same-ms'",
        fallbackBranchIds: ['missing-branch'],
      });
      assert.equal(fallbackMain.type, 'succeeded');
      assert.deepEqual(decodeArrowIpcStream(
        new Uint8Array(await (await SqlQueries.getResults(platform, fallbackMain.queryId)).arrayBuffer()),
      ).rows, [{ id: 'same-ms', reading: 0 }]);

      await assert.rejects(
        SqlQueries.execute(platform, { query: 'SELECT 1', fallbackBranchIds: [''] }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidSqlQuery' },
      );
      await assert.rejects(
        SqlQueries.execute(platform, { query: 'SELECT 1', fallbackBranchIds: 'lab' as never }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidSqlQuery' },
      );

      // 6. Empty / malformed / invalid SQL & serialization format errors
      await assert.rejects(
        SqlQueries.execute(platform, { query: '   ' }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidSqlQuery' },
      );
      await assert.rejects(
        SqlQueries.execute(platform, { query: 'SELECT 1', serializationFormat: 'JSON' as never }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidSerializationFormat' },
      );
      await assert.rejects(
        SqlQueries.execute(platform, { query: 'SELECT ARRAY(1, 2) AS items', serializationFormat: 'CSV' }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'ColumnTypesNotSupported' },
      );
      await assert.rejects(
        SqlQueries.execute(platform, { query: 'SELECT (' }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'sql-syntax-error' },
      );
      await assert.rejects(
        SqlQueries.execute(platform, { query: 'DELETE FROM Measurement' }),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'sql-write-refused' },
      );

      // 7. Failed query saved state: getStatus (failed + errorMessage), cancel (204 no-op), getResults (500 QueryFailed)
      const failedExec = await authed('/api/v2/sqlQueries/execute', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'SELECT id FROM MissingTable' }),
      });
      assert.equal(failedExec.status, 400);
      const failedBody = await failedExec.json();
      assert.equal(failedBody.type, 'failed');
      assert.equal(failedBody.errorName, 'sql-unknown-table');
      assert.equal(typeof failedBody.queryId, 'string');
      const failedId: string = failedBody.queryId;

      const failedStatus = await SqlQueries.getStatus(platform, failedId);
      assert.equal(failedStatus.type, 'failed');
      assert.equal(typeof failedStatus.errorMessage, 'string');
      assert.ok(failedStatus.errorMessage.length > 0);

      await SqlQueries.cancel(platform, failedId);
      assert.equal((await SqlQueries.getStatus(platform, failedId)).type, 'failed');
      await assert.rejects(
        SqlQueries.getResults(platform, failedId),
        { statusCode: 500, errorCode: 'INTERNAL', errorName: 'QueryFailed' },
      );

      // 8. Nonexistent queryId 404 contract across getStatus, getResults, cancel
      const missingId = 'missing-query-id';
      await assert.rejects(
        SqlQueries.getStatus(platform, missingId),
        { statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'SqlQueryNotFound' },
      );
      await assert.rejects(
        SqlQueries.getResults(platform, missingId),
        { statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'SqlQueryNotFound' },
      );
      await assert.rejects(
        SqlQueries.cancel(platform, missingId),
        { statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'SqlQueryNotFound' },
      );

      // 9. Auth missing / invalid bearer on all 4 endpoints
      for (const [path, method] of [
        ['/api/v2/sqlQueries/execute', 'POST'],
        [`/api/v2/sqlQueries/${multiId}/getStatus`, 'GET'],
        [`/api/v2/sqlQueries/${multiId}/getResults`, 'GET'],
        [`/api/v2/sqlQueries/${multiId}/cancel`, 'POST'],
      ] as const) {
        const missingAuth = await raw(path, { method });
        assert.equal(missingAuth.status, 401);
        assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');
        const badAuth = await raw(path, { method, headers: { authorization: 'Bearer invalid.token.value' } });
        assert.equal(badAuth.status, 401);
        assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');
      }

      // 10. HTTP method validation precedes queryId lookup
      for (const [path, method] of [
        ['/api/v2/sqlQueries/execute', 'GET'],
        [`/api/v2/sqlQueries/${missingId}/getStatus`, 'POST'],
        [`/api/v2/sqlQueries/${missingId}/getResults`, 'POST'],
        [`/api/v2/sqlQueries/${missingId}/cancel`, 'GET'],
      ] as const) {
        const wrongMethod = await authed(path, { method });
        assert.equal(wrongMethod.status, 405);
        assert.equal((await wrongMethod.json()).errorName, 'MethodNotAllowed');
      }

      // 11. Query param validation: GA ID 51-54 accept optional ?preview=true, reject malformed/unsupported params;
      //     @beta executeOntology still requires ?preview=true (400 PreviewModeRequired).
      const previewExec = await authed('/api/v2/sqlQueries/execute?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'SELECT 1 AS ok' }),
      });
      assert.equal(previewExec.status, 200);
      const { queryId: previewId } = await previewExec.json();
      assert.equal((await authed(`/api/v2/sqlQueries/${previewId}/getStatus?preview=true`)).status, 200);
      assert.equal((await authed(`/api/v2/sqlQueries/${previewId}/getResults?preview=true`, {
        headers: { accept: FOUNDRY_SQL_BINARY_MIME },
      })).status, 200);
      assert.equal((await authed(`/api/v2/sqlQueries/${previewId}/cancel?preview=true`, { method: 'POST' })).status, 204);

      for (const [path, method] of [
        ['/api/v2/sqlQueries/execute?preview=invalid', 'POST'],
        ['/api/v2/sqlQueries/execute?branch=lab', 'POST'],
        ['/api/v2/sqlQueries/execute?scenarioRid=ri.foundry.main.scenario.1', 'POST'],
        [`/api/v2/sqlQueries/${multiId}/getStatus?preview=invalid`, 'GET'],
        [`/api/v2/sqlQueries/${multiId}/getStatus?format=json`, 'GET'],
        [`/api/v2/sqlQueries/${multiId}/getResults?format=xml`, 'GET'],
        [`/api/v2/sqlQueries/${multiId}/cancel?branch=lab`, 'POST'],
      ] as const) {
        const badParam = await authed(path, {
          method,
          ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'SELECT 1' }) } : {}),
        });
        assert.equal(badParam.status, 400, path);
        assert.equal((await badParam.json()).errorName, 'UnsupportedParameter', path);
      }

      const missingOntologyPreview = await authed('/api/v2/sqlQueries/executeOntology', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ontologyIdentifier: ontology, query: 'SELECT 1 AS ok' }),
      });
      assert.equal(missingOntologyPreview.status, 400);
      assert.equal((await missingOntologyPreview.json()).errorName, 'PreviewModeRequired');

      const result = summary();
      assert.ok(result.calls > 0 && result.arrow > 0 && result.csv > 0);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((value, i) => assert.equal(value, reference[i], 'async_sql request ' + i));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_SQL_OBSERVED ' + JSON.stringify({
        version,
        suite: 'async_sql',
        calls: result.calls,
        arrow: result.arrow,
        csv: result.csv,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}

/**
 * Verifies asynchronous state transitions (running -> QueryRunning / succeeded / canceled -> QueryCanceled /
 * failed -> QueryFailed) across all 3 official @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0).
 */
export async function assertAsyncSqlLifecycleClients(
  t: TestContext,
  base: string,
  token: string,
  transport: typeof fetch,
  gate: AsyncSqlGate,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('Async SQL Queries v2 (ID 51-54) running/cancel/fail lifecycle with OSDK ' + version, async sub => {
      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createObserver(base, transport);
      const platform = createPlatformClient(base, async () => token, undefined, observe);

      // 1. running -> getResults timeout (QueryRunning) -> long-poll completes (Arrow) -> idempotent cancel
      const firstBlock = gate.blockNext();
      const running = await SqlQueries.execute(platform, {
        query: "SELECT id, reading FROM Measurement WHERE id = 'high'",
      });
      assert.equal(running.type, 'running');
      await firstBlock.entered;
      assert.equal((await SqlQueries.getStatus(platform, running.queryId)).type, 'running');

      await assert.rejects(
        SqlQueries.getResults(platform, running.queryId),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryRunning' },
      );

      const waitingResults = SqlQueries.getResults(platform, running.queryId);
      firstBlock.release();
      const arrowResponse = await waitingResults;
      assert.equal(arrowResponse.status, 200);
      assert.equal(arrowResponse.headers.get('content-type'), FOUNDRY_SQL_BINARY_MIME);
      const decoded = decodeArrowIpcStream(new Uint8Array(await arrowResponse.arrayBuffer()), { strictTypes: true });
      assert.deepEqual(decoded.schema.map(field => field.type), ['Utf8', 'Int64']);
      assert.deepEqual(decoded.rows, [{ id: 'high', reading: '9223372036854775807' }]);

      assert.equal((await SqlQueries.getStatus(platform, running.queryId)).type, 'succeeded');
      await SqlQueries.cancel(platform, running.queryId);
      assert.equal((await SqlQueries.getStatus(platform, running.queryId)).type, 'succeeded');

      // 2. running -> cancel (204) -> getStatus (canceled) -> getResults (QueryCanceled)
      const cancelBlock = gate.blockNext();
      const toCancel = await SqlQueries.execute(platform, {
        query: 'SELECT id FROM Measurement ORDER BY id',
      });
      assert.equal(toCancel.type, 'running');
      await cancelBlock.entered;
      assert.equal((await SqlQueries.getStatus(platform, toCancel.queryId)).type, 'running');
      await SqlQueries.cancel(platform, toCancel.queryId);
      assert.equal((await SqlQueries.getStatus(platform, toCancel.queryId)).type, 'canceled');
      await assert.rejects(
        SqlQueries.getResults(platform, toCancel.queryId),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryCanceled' },
      );
      cancelBlock.release();
      // Canceling an already-canceled query is an idempotent 204 no-op.
      await SqlQueries.cancel(platform, toCancel.queryId);
      assert.equal((await SqlQueries.getStatus(platform, toCancel.queryId)).type, 'canceled');
      await assert.rejects(
        SqlQueries.getResults(platform, toCancel.queryId),
        { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryCanceled' },
      );

      // 3. running -> background SQL failure -> getResults (500 QueryFailed) -> getStatus (failed) -> cancel (204 no-op)
      const failed = await SqlQueries.execute(platform, {
        query: 'SELECT id FROM MissingTable',
      });
      assert.equal(failed.type, 'running');
      await assert.rejects(
        SqlQueries.getResults(platform, failed.queryId),
        { statusCode: 500, errorCode: 'INTERNAL', errorName: 'QueryFailed' },
      );
      const failedStatus = await SqlQueries.getStatus(platform, failed.queryId);
      assert.equal(failedStatus.type, 'failed');
      assert.equal(failedStatus.errorMessage, 'sql-unknown-table');
      await SqlQueries.cancel(platform, failed.queryId);
      assert.equal((await SqlQueries.getStatus(platform, failed.queryId)).type, 'failed');

      const result = summary();
      assert.ok(result.calls > 0 && result.arrow > 0);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((value, i) => assert.equal(value, reference[i], 'async_sql_lifecycle request ' + i));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_SQL_OBSERVED ' + JSON.stringify({
        version,
        suite: 'async_sql_lifecycle',
        calls: result.calls,
        arrow: result.arrow,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
