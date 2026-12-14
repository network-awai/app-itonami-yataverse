import assert from 'node:assert/strict';
import { executeAsyncV2 } from 'osdk-functions-293/v2/Query';
export { executeAsyncV2 };
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { createClient, createPlatformClient } from '@osdk/client';
import { OntologiesV2 } from '@osdk/foundry.ontologies';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { execute as executeOntologyQuery } from '@osdk/foundry.ontologies/Query';
import { get as getOntologyQueryType, getByRidBatch as getOntologyQueryTypeBatch, list as listOntologyQueryTypes } from '@osdk/foundry.ontologies/QueryType';

// Use the Platform SDK version pinned transitively by the audited OSDK.
export const Query = await import(createRequire(import.meta.resolve('@osdk/client')).resolve('@osdk/foundry.functions/Query'));
export const Execution = await import(createRequire(import.meta.resolve('@osdk/client')).resolve('@osdk/foundry.functions/Execution'));
import { branchRid, deferredName, deferredRid, foreignBranchRid, globalName, globalRid, preview, rangedHostedName, scopedName, scopedRid, sqlName, sqlRid } from './functions-query-model.mts';
export * from './functions-query-model.mts';

export async function assertFunctionsV2(platform: ReturnType<typeof createPlatformClient>) {
  const newest = await Query.get(platform, globalName, preview);
  assert.deepEqual(newest, {
    apiName: globalName, rid: globalRid, version: '1.10.0', description: '',
    parameters: { price: { dataType: { type: 'integer' }, required: true } }, output: { type: 'integer' },
  });
  const published = await Query.get(platform, globalName, { ...preview, latestVersionResolution: 'PUBLISH_TIME' });
  assert.equal(published.version, '2.0.0-beta');
  assert.equal((await Query.getByRid(platform, { ...preview, rid: globalRid, includePrerelease: true })).version, '2.0.0-beta');
  assert.equal((await Query.getByRid(platform, { ...preview, rid: globalRid, version: '1.2.0', includePrerelease: false })).version, '1.2.0');
  const batch = await Query.getByRidBatch(platform, [
    { rid: globalRid, version: '1.2.0' }, { rid: 'ri.function-registry.main.function.missing' },
    { rid: scopedRid }, { rid: sqlRid }, { rid: globalRid, version: '3.0.0' },
  ], preview);
  assert.deepEqual(batch.data.map(query => [query.apiName, query.version]), [
    [globalName, '1.2.0'], [scopedName, '1.0.0'], [sqlName, '1.0.0'],
  ]);
  assert.equal((await Query.get(platform, sqlName, preview)).rid, sqlRid);
  assert.deepEqual(await Query.execute(platform, globalName, { parameters: { price: 5 } }, preview), { value: 15 });
  assert.deepEqual(await Query.execute(platform, globalName, { parameters: { price: 5 }, version: '1.2.0' }, preview), { value: 7 });
  assert.deepEqual(await Query.execute(platform, globalName, { parameters: { price: 5 }, branch: branchRid }, preview), { value: 35 });
  assert.deepEqual(await Query.execute(platform, globalName, {
    parameters: { price: 5 }, latestVersionResolution: 'PUBLISH_TIME',
  }, preview), { value: 25 });
  const sse = await Query.streamingExecute(platform, globalName, { parameters: { price: 5 } }, preview);
  assert.deepEqual(await Array.fromAsync(sse), [{ type: 'data', value: 15 }]);
  const events = await Query.streamingExecuteEvents(platform, globalName, {
    parameters: { price: 5 }, branch: branchRid, version: '3.0.0',
  }, preview);
  assert.deepEqual(await Array.fromAsync(events), [{ type: 'data', value: 35 }]);
  await assert.rejects(Query.streamingExecuteEvents(platform, globalName, { parameters: { price: 5 } }, {}),
    { statusCode: 400, errorName: 'PreviewModeRequired' });
  await assert.rejects(Query.get(platform, globalName, {}), { statusCode: 400, errorName: 'PreviewModeRequired' });
  await assert.rejects(Query.getByRid(platform, { ...preview, rid: 'invalid' }), { statusCode: 400, errorName: 'InvalidFunctionRid' });
  await assert.rejects(Query.getByRidBatch(platform, Array.from({ length: 101 }, () => ({ rid: globalRid })), preview),
    { statusCode: 400, errorName: 'InvalidBatchRequest' });
  await assert.rejects(Query.get(platform, 'missing', preview), { statusCode: 404, errorName: 'QueryNotFound' });
  await assert.rejects(Query.execute(platform, globalName, { version: '^1.2.0', parameters: { price: 5 } }, preview),
    { statusCode: 400, errorName: 'InvalidStreamingExecuteQueryRequest' });
  await assert.rejects(Query.execute(platform, globalName, { parameters: {} }, preview),
    { statusCode: 400, errorName: 'InvalidQueryParameters' });
  await assert.rejects(Query.execute(platform, scopedName, { parameters: { price: 5 } }, preview),
    { statusCode: 404, errorName: 'QueryTypeNotFound' });
}

export async function assertOntologyQueryVersions(platform: ReturnType<typeof createPlatformClient>, ontology: string) {
  const execute = (version?: string, branch?: string) =>
    executeOntologyQuery(platform, ontology, rangedHostedName, { parameters: { price: 0 } }, { version, branch });
  assert.deepEqual(await execute(), { value: 199 });
  assert.deepEqual(await execute('1.2.0'), { value: 12 });
  assert.deepEqual(await execute('^1.2.0'), { value: 110 });
  assert.deepEqual(await execute('>=1.0.0 <2.0.0'), { value: 110 });
  assert.deepEqual(await execute('~1.2'), { value: 12 });
  assert.deepEqual(await execute('>=2.0.0-beta.1 <2.0.0'), { value: 199 });
  assert.deepEqual(await execute('1.0.0 - 1.9.9 || >=2.0.0 <3.0.0'), { value: 200 });
  assert.deepEqual(await execute('^1.2.0', branchRid), { value: 120 });
  assert.deepEqual(await execute('legacy-release'), { value: 1 });
  await assert.rejects(execute('3.x'), { statusCode: 404, errorName: 'QueryTypeNotFound' });
  await assert.rejects(execute('>=invalid'), { statusCode: 400, errorName: 'InvalidQueryVersion' });
  const queryType = await getOntologyQueryType(platform, ontology, rangedHostedName);
  assert.equal(queryType.version, '2.0.0-beta.1');
  assert.deepEqual(queryType.typeReferences, {});
  assert.equal((await getOntologyQueryType(platform, ontology, rangedHostedName, { version: '1.2.0' })).version, '1.2.0');
  await assert.rejects(getOntologyQueryType(platform, ontology, rangedHostedName, { version: '^1.2.0' }),
    { statusCode: 404, errorName: 'QueryTypeNotFound' });
}

export async function assertOntologyQueryCatalog(platform: ReturnType<typeof createPlatformClient>, ontology: string) {
  const first = await listOntologyQueryTypes(platform, ontology, { pageSize: 1 });
  assert.equal(first.data.length, 1);
  assert.ok(first.nextPageToken);
  const all = [...first.data];
  let cursor: string | undefined = first.nextPageToken;
  while (cursor) {
    const next = await listOntologyQueryTypes(platform, ontology, { pageSize: 1, pageToken: cursor });
    all.push(...next.data);
    cursor = next.nextPageToken;
  }
  const names = all.map(entry => entry.apiName);
  assert.deepEqual(names, [...new Set(names)].sort());
  assert.ok(names.includes(sqlName));
  for (const hidden of [globalName, deferredName, 'foreignScopedPrice', 'unrelatedInvalidSql']) assert.ok(!names.includes(hidden));
  const hosted = await getOntologyQueryType(platform, ontology, rangedHostedName);
  assert.equal(hosted.version, '2.0.0-beta.1');
  assert.deepEqual(all.find(entry => entry.apiName === rangedHostedName), hosted);
  const full = await OntologiesV2.getFullMetadata(platform, ontology, preview);
  assert.deepEqual(full.queryTypes, Object.fromEntries(all.map(entry => [entry.apiName, entry])));
  const select = (queryTypes: string[], branch?: string) => OntologiesV2.loadMetadata(platform, ontology, {
    objectTypes: [], linkTypes: [], actionTypes: [], interfaceTypes: [], queryTypes,
  }, { ...preview, branch });
  const selected = await select([rangedHostedName, rangedHostedName + ':1.2.0', sqlName, 'unrelatedInvalidSql', 'missing']);
  assert.deepEqual(Object.keys(selected.queryTypes).sort(), [sqlName, rangedHostedName, rangedHostedName + ':1.2.0'].sort());
  assert.deepEqual(selected.queryTypes[sqlName], full.queryTypes[sqlName]);
  assert.deepEqual(selected.queryTypes[rangedHostedName], hosted);
  assert.equal(selected.queryTypes[rangedHostedName + ':1.2.0'].version, '1.2.0');
  const batch = (requests: Array<{ queryTypeRid: string; functionVersion?: string }>, branch?: string) =>
    getOntologyQueryTypeBatch(platform, ontology, { requests }, { ...preview, branch });
  assert.deepEqual((await batch([
    { queryTypeRid: hosted.rid },
    { queryTypeRid: 'ri.function-registry.main.function.missing' },
    { queryTypeRid: globalRid },
    { queryTypeRid: 'ri.function-registry.main.function.foreign-price' },
    { queryTypeRid: hosted.rid, functionVersion: '1.2.0' },
    { queryTypeRid: hosted.rid, functionVersion: '3.0.0' },
    { queryTypeRid: sqlRid },
  ])).data.map(entry => [entry.apiName, entry.version]), [
    [rangedHostedName, '2.0.0-beta.1'], [rangedHostedName, '1.2.0'], [sqlName, '1.0.0'],
  ]);
  const branchPage = await listOntologyQueryTypes(platform, ontology, { branch: branchRid });
  assert.deepEqual(branchPage.data.map(entry => [entry.apiName, entry.version]), [[rangedHostedName, '1.20.0']]);
  assert.deepEqual(await getOntologyQueryType(platform, ontology, rangedHostedName, { branch: branchRid, version: '1.20.0' }),
    branchPage.data[0]);
  for (const name of ['missing', sqlName, globalName, 'foreignScopedPrice']) {
    await assert.rejects(getOntologyQueryType(platform, ontology, name, { branch: branchRid }),
      { statusCode: 404, errorName: 'QueryTypeNotFound' });
  }
  await assert.rejects(getOntologyQueryType(platform, ontology, rangedHostedName, { branch: branchRid, version: '1.2.0' }),
    { statusCode: 404, errorName: 'QueryTypeNotFound' });
  for (const branch of ['missing', foreignBranchRid]) {
    await assert.rejects(getOntologyQueryType(platform, ontology, 'foreignScopedPrice', { branch }),
      { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  }
  const branchMetadata = await OntologiesV2.getFullMetadata(platform, ontology, { ...preview, branch: branchRid });
  assert.deepEqual(branchMetadata.queryTypes, { [rangedHostedName]: branchPage.data[0] });
  const exact = rangedHostedName + ':1.20.0';
  const branchSelection = await select([
    rangedHostedName, exact, rangedHostedName + ':1.2.0', sqlName, globalName, 'foreignScopedPrice', 'missing',
  ], branchRid);
  assert.deepEqual(branchSelection.queryTypes, { [rangedHostedName]: branchPage.data[0], [exact]: branchPage.data[0] });
  assert.deepEqual((await select([], branchRid)).queryTypes, {});
  await assert.rejects(select([rangedHostedName], 'missing'), { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  await assert.rejects(OntologiesV2.getFullMetadata(platform, ontology, { ...preview, branch: 'missing' }),
    { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  assert.deepEqual((await batch([{ queryTypeRid: hosted.rid }, { queryTypeRid: sqlRid }], branchRid)).data, branchPage.data);
  await assert.rejects(listOntologyQueryTypes(platform, ontology, { branch: branchRid, pageSize: 1, pageToken: first.nextPageToken }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(batch(Array.from({ length: 101 }, () => ({ queryTypeRid: hosted.rid }))),
    { statusCode: 400, errorName: 'InvalidBatchRequest' });
  return full;
}

export async function assertGeneratedQuerySdk(
  t: TestContext, full: Awaited<ReturnType<typeof assertOntologyQueryCatalog>>, client: ReturnType<typeof createClient>,
) {
  const scratch = join(import.meta.dirname, '..', '..', '.agent-output');
  await fs.mkdir(scratch, { recursive: true });
  const directory = await fs.mkdtemp(join(scratch, 'query-sdk-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sdk = join(directory, 'sdk');
  await generateClientSdkVersionTwoPointZero(full, 'query-proof', fs, sdk, 'module');
  const bundle = join(directory, 'sdk.js');
  await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
  const generated = await import(pathToFileURL(bundle).href);
  assert.equal(generated[rangedHostedName].version, '2.0.0-beta.1');
  assert.equal(await client(generated[rangedHostedName]).executeFunction({ price: 0 }), 199);
  assert.deepEqual(await client(generated[sqlName]).executeFunction({}), [{ price: 5 }]);
}

export async function assertAsyncFunctionsV2(platform: ReturnType<typeof createPlatformClient>, ontology: string) {
  async function start(price: number) {
    const submitted = await Query.executeAsync(platform, deferredName, { parameters: { price } }, preview);
    assert.equal(submitted.type, 'submitted');
    assert.match(submitted.executionId, /^[0-9a-f-]+$/);
    return submitted.executionId;
  }
  const id = await start(14);
  assert.deepEqual(await Execution.getResult(platform, id, { timeout: 0 }, preview), { type: 'running' });
  assert.deepEqual(await Execution.getResult(platform, id, { timeout: 3 }, preview), { type: 'succeeded', value: 28 });
  assert.deepEqual(await Execution.cancel(platform, id, preview), { id });
  assert.deepEqual(await Execution.getResult(platform, id, { timeout: 400 }, preview), { type: 'succeeded', value: 28 });
  await assert.rejects(Execution.getResult(platform, id, { timeout: -1 }, preview),
    { statusCode: 400, errorName: 'InvalidGetResultExecutionRequest' });

  const failed = await start(-1);
  await assert.rejects(Execution.getResult(platform, failed, { timeout: 3 }, preview), error => {
    assert.equal(error.statusCode, 400);
    assert.equal(error.errorName, 'AsyncQueryRuntimeError');
    assert.equal(error.parameters.functionRid, deferredRid);
    assert.doesNotMatch(JSON.stringify(error), /private function error/);
    return true;
  });

  const canceled = await start(-2);
  const outcome = Execution.getResult(platform, canceled, { timeout: 3 }, preview);
  const checkCanceled = assert.rejects(outcome, { statusCode: 400, errorName: 'AsyncQueryCanceled' });
  assert.deepEqual(await Execution.cancel(platform, canceled, preview), { id: canceled });
  await checkCanceled;
  assert.deepEqual(await Execution.cancel(platform, canceled, preview), { id: canceled });
  await assert.rejects(Execution.cancel(platform, 'unknown-execution', preview),
    { statusCode: 404, errorName: 'ExecutionNotFound' });

  const byRid = (rid: string) => ({ type: 'rid', rid } as const);
  const byName = (apiName: string) => ({ type: 'ontology', apiName, ontology } as const);
  for (const query of [byRid(sqlRid), byName(sqlName)]) {
    assert.deepEqual(await executeAsyncV2(platform, { query, parameters: {} }, preview),
      { type: 'completed', value: [{ price: 5 }] });
  }
  for (const [request, value] of [
    [{ query: byName(scopedName) }, 5],
    [{ query: byRid(scopedRid) }, 5],
    [{ query: byRid(globalRid), version: '1.2.0' }, 7],
    [{ query: byRid(globalRid), branch: branchRid }, 35],
  ] as const) {
    const job = await executeAsyncV2(platform, { ...request, parameters: { price: 5 } }, preview);
    assert.equal(job.type, 'submitted');
    assert.deepEqual(await Execution.getResult(platform, job.executionId, { timeout: 3 }, preview), { type: 'succeeded', value });
  }
  for (const rid of ['ri.function-registry.main.function.foreign-price', 'ri.function-registry.main.function.unknown']) {
    await assert.rejects(executeAsyncV2(platform, { query: byRid(rid), parameters: { price: 5 } }, preview),
      { statusCode: 404, errorName: 'QueryTypeNotFound' });
  }
  await assert.rejects(executeAsyncV2(platform, { query: byRid('invalid'), parameters: {} }, preview),
    { statusCode: 400, errorName: 'InvalidFunctionRid' });
  const mixed = { ...byName(scopedName), rid: globalRid };
  await assert.rejects(executeAsyncV2(platform, { query: mixed, parameters: { price: 5 } }, preview),
    { statusCode: 400, errorName: 'InvalidExecuteAsyncV2QueryRequest' });
  const sql = await Query.executeAsync(platform, sqlName, { ontology, parameters: {} }, preview);
  assert.deepEqual(sql, { type: 'completed', value: [{ price: 5 }] });
  const scoped = await Query.executeAsync(platform, scopedName, { ontology, parameters: { price: 5 } }, preview);
  assert.equal(scoped.type, 'submitted');
  assert.deepEqual(await Execution.getResult(platform, scoped.executionId, { timeout: 3 }, preview), { type: 'succeeded', value: 5 });
  return id;
}
