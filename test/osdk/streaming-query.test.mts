import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { execute as executeOntologyQuery } from '@osdk/foundry.ontologies/Query';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__executeStreamingFunction as streamingFunction } from '@osdk/api/unstable';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { Query, preview } from '../foundry/functions-query-fixture.mts';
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
  const platform = createPlatformClient(server.url, async () => token);
  const ranged = (version: string) => executeOntologyQuery(platform, model.rid, apiName, { parameters: {} }, { version });
  assert.deepEqual((await ranged('^1.0.0')).value, [{ sample: 7 }]);
  assert.deepEqual((await ranged('>=2.0.0-beta.1 <2.0.0')).value, [{ sample: 9 }]);
  const streaming = client(streamingFunction);
  const descriptor = { type: 'query', apiName, version: '1.2.0', isFixedVersion: true } as const;
  assert.deepEqual(await Array.fromAsync(streaming.executeStreamingFunction(descriptor, {})), [{ sample: 2 }]);
  assert.deepEqual(await client(descriptor as any).executeFunction({}), [{ sample: 2 }]);
  const metadata = new URL(`/api/v2/ontologies/${model.rid}/queryTypes/${apiName}?version=1.2.0`, server.url);
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await (await fetch(metadata, { headers })).json()).version, '1.2.0');
  metadata.search = '';
  assert.equal((await (await fetch(metadata, { headers })).json()).version, '2.0.0-beta.1');
  assert.deepEqual(await client({ type: 'query', apiName } as any).executeFunction({}), [{ sample: 9 }]);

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
    [await fetch(endpoint, { method: 'POST' }), 401, 'MissingCredentials'],
    [await fetchSse({}, endpoint, 'untrusted'), 401, 'Default:Unauthorized'],
  ] as const) {
    assert.equal(response.status, status, name);
    const error = await response.json();
    assert.equal(error.errorName, name);
    if (status === 401) {
      assert.equal(error.errorCode, 'UNAUTHORIZED');
      assert.ok(error.errorInstanceId);
      assert.deepEqual(error.parameters, {});
    }
  }
});

test('official OSDK receives hosted Function values during execution and disconnect aborts the producer', { timeout: 10000 }, async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const nextBatch = Promise.withResolvers<void>();
  const nextEventBatch = Promise.withResolvers<void>();
  const finalized = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const apiName = 'hostedSamples';
  const func = { type: 'query', apiName } as const;
  const branch = 'ri.branch..branch.samples';
  const definition = {
    apiName, rid: 'ri.function-registry.main.function.hosted-samples', version: '1.0.0', ontology: model.rid,
    parameters: { mode: { dataType: { type: 'string' }, required: true } }, elementType: { type: 'string' },
    async *execute({ mode }: Readonly<Record<string, unknown>>, signal: AbortSignal) {
      if (mode === 'empty') return;
      if (mode === 'cancel') {
        try {
          signal.addEventListener('abort', () => aborted.resolve(), { once: true });
          yield 'first';
          await aborted.promise;
          return;
        } finally {
          finalized.resolve();
        }
      }
      yield 'first';
      if (mode === 'error') throw new Error('internal exception detail');
      await (mode === 'events' ? nextEventBatch.promise : nextBatch.promise);
      yield 'second';
    },
  };
  const server = await startOsdkServer({
    models: [model], token, seed: false,
    streamingFunctions: [
      definition,
      { ...definition, branch, version: '2.0.0', async *execute() { yield 'branch'; } },
      { ...definition, apiName: 'globalSamples', ontology: undefined, async *execute() { yield 'global'; } },
    ],
  });
  t.after(() => { nextBatch.resolve(); nextEventBatch.resolve(); aborted.resolve(); });
  t.after(() => server.close());
  const sdk = createClient(server.url, model.rid, async () => token);
  const iterator = sdk(streamingFunction).executeStreamingFunction(func, { mode: 'multiple' })[Symbol.asyncIterator]();
  assert.deepEqual(await iterator.next(), { done: false, value: 'first' });
  nextBatch.resolve();
  assert.deepEqual(await iterator.next(), { done: false, value: 'second' });
  assert.equal((await iterator.next()).done, true);
  const platform = createPlatformClient(server.url, async () => token);
  const events = await Query.streamingExecuteEvents(platform, apiName, {
    ontology: model.apiName, parameters: { mode: 'events' },
  }, preview);
  assert.deepEqual(await events.next(), { done: false, value: { type: 'data', value: ['first'] } });
  nextEventBatch.resolve();
  assert.deepEqual(await Array.fromAsync(events), [{ type: 'data', value: ['second'] }]);
  assert.deepEqual(await Array.fromAsync(sdk(streamingFunction).executeStreamingFunction(func, { mode: 'empty' })), []);
  const branchSdk = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branch });
  const versioned = { ...func, isFixedVersion: true, version: '2.0.0' } as const;
  assert.deepEqual(await Array.fromAsync(branchSdk(streamingFunction).executeStreamingFunction(versioned, { mode: 'multiple' })), ['branch']);
  await assert.rejects(Array.fromAsync(sdk(streamingFunction).executeStreamingFunction(versioned, { mode: 'multiple' })),
    { statusCode: 404, errorName: 'QueryTypeNotFound' });

  const request = (parameters: object, extra: { apiName?: string; omitOntology?: boolean; signal?: AbortSignal } = {}) =>
    fetch(new URL(`/api/v2/functions/queries/${extra.apiName ?? apiName}/streamingExecute?preview=true`, server.url), {
      method: 'POST',
      headers: { 'authorization': `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ontology: extra.omitOntology ? undefined : model.rid, parameters }),
      signal: extra.signal,
    });
  const failure = await request({ mode: 'error' });
  const frames = (await failure.text()).trim().split('\n\n').map(frame => JSON.parse(frame.slice('data: '.length)));
  assert.deepEqual(frames[0], { type: 'data', value: ['first'] });
  assert.equal(frames.length, 2);
  assert.equal(frames[1].type, 'error');
  assert.equal(frames[1].errorName, 'QueryRuntimeError');
  assert.equal(frames[1].errorCode, 'INVALID_ARGUMENT');
  assert.equal(frames[1].errorDescription, undefined);
  const invalid = await request({});
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).errorName, 'InvalidQueryParameters');
  const global = await request({ mode: 'multiple' }, { apiName: 'globalSamples', omitOntology: true });
  assert.equal(await global.text(), 'data: {"type":"data","value":["global"]}\n\n');

  const controller = new AbortController();
  const early = await request({ mode: 'cancel' }, { signal: controller.signal });
  const reader = early.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /"value":\["first"\]/);
  controller.abort();
  await aborted.promise;
  await finalized.promise;
});
