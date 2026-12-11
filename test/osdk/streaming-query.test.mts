import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient } from '@osdk/client';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__executeStreamingFunction as streamingFunction } from '@osdk/api/unstable';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

test('official OSDK consumes SQL Function SSE with versioned output and a terminal runtime error', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const apiName = 'sampleForStreaming';
  const branchRid = 'ri.branch..branch.test-lab';
  const server = await startOsdkServer({
    models: [model], token, seed: false,
    branches: { lab: { rid: branchRid, modifies: [
      { objectType: 'ProbeItem', primaryKey: 'i', properties: { label: 'branch label' } },
    ] } },
    sqlFunctions: [
      { apiName, version: '1.2.0', publishedAt: '2026-08-01T00:00:00Z', sql: 'SELECT 2 AS sample' },
      { apiName, version: '1.10.0', publishedAt: '2026-08-02T00:00:00Z', sql: 'SELECT 7 AS sample' },
      { apiName, version: '2.0.0-beta.1', publishedAt: '2026-08-03T00:00:00Z', sql: 'SELECT 9 AS sample' },
      { apiName: 'requiresAmount', sql: 'DECLARE @amount INT; SELECT @amount AS sample' },
      { apiName: 'emptyRows', sql: "SELECT itemId FROM ProbeItem WHERE itemId = 'absent'" },
      { apiName: 'localBranchLabel', sql: 'SELECT label FROM ProbeItem' },
    ],
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [{ itemId: 'i', label: 'main label' }] });
  const client = createClient(server.url, model.rid, async () => token);
  const streaming = client(streamingFunction);
  const descriptor = { type: 'query', apiName, version: '1.2.0', isFixedVersion: true } as const;
  assert.deepEqual(await Array.fromAsync(streaming.executeStreamingFunction(descriptor, {})), [{ sample: 2 }]);
  assert.deepEqual(await client(descriptor as any).executeFunction({}), [{ sample: 2 }]);
  const metadata = new URL(`/api/v2/ontologies/${model.rid}/queryTypes/${apiName}?version=1.2.0`, server.url);
  assert.equal((await (await fetch(metadata, { headers: { authorization: `Bearer ${token}` } })).json()).version, '1.2.0');

  const endpoint = new URL(`/api/v2/functions/queries/${apiName}/streamingExecute?preview=true`, server.url);
  const fetchSse = (body = {}, url = endpoint, bearer = token) => fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ ontology: model.apiName, ...body }),
  });
  const lastRelease = await fetchSse();
  assert.equal(lastRelease.status, 200);
  assert.equal(lastRelease.headers.get('content-type'), 'text/event-stream');
  assert.equal(await lastRelease.text(), 'data: {"type":"data","value":[{"sample":7}]}\n\n');
  const byPublish = await fetchSse({ latestVersionResolution: 'PUBLISH_TIME' });
  assert.equal(await byPublish.text(), 'data: {"type":"data","value":[{"sample":9}]}\n\n');
  const stableByPublish = await fetchSse({ latestVersionResolution: 'PUBLISH_TIME', includePrerelease: false });
  assert.equal(await stableByPublish.text(), 'data: {"type":"data","value":[{"sample":7}]}\n\n');

  const failure = await fetchSse({}, new URL(endpoint.href.replace(apiName, 'requiresAmount')));
  assert.equal(failure.status, 200);
  const frame = await failure.text();
  assert.match(frame, /^data: [^\n]+\n\n$/);
  const event = JSON.parse(frame.slice('data: '.length));
  assert.equal(event.type, 'error');
  assert.equal(event.errorName, 'QueryRuntimeError');
  assert.match(event.errorDescription, /missing required parameter/);
  assert.match(event.errorInstanceId, /^[a-f0-9-]{36}$/);

  const empty = await fetchSse({}, new URL(endpoint.href.replace(apiName, 'emptyRows')));
  assert.equal(await empty.text(), 'data: {"type":"data","value":[]}\n\n');
  const branched = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branchRid });
  const branchedQuery = { type: 'query', apiName: 'localBranchLabel' } as const;
  assert.deepEqual(await branched(branchedQuery as any).executeFunction({}), [{ label: 'branch label' }]);
  assert.deepEqual(await Array.fromAsync(branched(streamingFunction).executeStreamingFunction(branchedQuery, {})), [{ label: 'branch label' }]);
  const transaction = new URL(endpoint);
  transaction.searchParams.set('transactionId', 'unowned-transaction');
  for (const [response, status, name] of [
    [await fetchSse({ version: '8.0.0' }), 404, 'QueryTypeNotFound'],
    [await fetchSse({ parameters: [] }), 400, 'InvalidStreamingExecuteQueryRequest'],
    [await fetchSse({ ontology: 'differentOntology' }), 404, 'OntologyNotFound'],
    [await fetchSse({ ontology: undefined }), 404, 'QueryTypeNotFound'],
    [await fetchSse({ branch: 'missing-branch' }), 404, 'OntologyBranchNotFound'],
    [await fetchSse({}, new URL(endpoint.pathname, server.url)), 400, 'PreviewModeRequired'],
    [await fetchSse({}, transaction), 404, 'OntologyTransactionNotFound'],
    [await fetchSse({}, endpoint, 'untrusted'), 401, 'MissingCredentials'],
  ] as const) {
    assert.equal(response.status, status, name);
    assert.equal((await response.json()).errorName, name);
  }
});
