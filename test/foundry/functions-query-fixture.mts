import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { createPlatformClient } from '@osdk/client';

// Use the Platform SDK version pinned transitively by the audited OSDK.
export const Query = await import(createRequire(import.meta.resolve('@osdk/client')).resolve('@osdk/foundry.functions/Query'));
import { branchRid, globalName, globalRid, preview, scopedName, scopedRid, sqlName, sqlRid } from './functions-query-model.mts';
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
  await assert.rejects(Query.get(platform, globalName, {}), { statusCode: 400, errorName: 'PreviewModeRequired' });
  await assert.rejects(Query.getByRid(platform, { ...preview, rid: 'invalid' }), { statusCode: 400, errorName: 'InvalidFunctionRid' });
  await assert.rejects(Query.getByRidBatch(platform, Array.from({ length: 101 }, () => ({ rid: globalRid })), preview),
    { statusCode: 400, errorName: 'InvalidBatchRequest' });
  await assert.rejects(Query.get(platform, 'missing', preview), { statusCode: 404, errorName: 'QueryNotFound' });
  await assert.rejects(Query.execute(platform, globalName, { parameters: {} }, preview),
    { statusCode: 400, errorName: 'InvalidQueryParameters' });
  await assert.rejects(Query.execute(platform, scopedName, { parameters: { price: 5 } }, preview),
    { statusCode: 404, errorName: 'QueryTypeNotFound' });
}
