import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertAsyncFunctionsV2, assertFunctionsV2, assertGeneratedQuerySdk, assertOntologyQueryCatalog, assertOntologyQueryVersions, globalName, priceFunctions, scopedName, sqlPriceFunction } from '../foundry/functions-query-fixture.mts';
import { assertFunctionValueTypes } from '../foundry/function-value-types-fixture.mts';
import { valueTypeCatalog } from '../foundry/function-value-types-model.mts';
import { deleteProbe } from './load.mts';

test('official Platform SDK reads and executes preview Functions v2 through loopback', async t => {
  const ontology = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({
    models: [ontology], token, seed: false,
    functions: priceFunctions(ontology.rid), sqlFunctions: [sqlPriceFunction], valueTypes: valueTypeCatalog(ontology.rid),
  });
  t.after(() => server.close());
  const platform = createPlatformClient(server.url, async () => token);
  await assertFunctionsV2(platform);
  await assertOntologyQueryVersions(platform, ontology.rid);
  const full = await assertOntologyQueryCatalog(platform, ontology.rid);
  await assertAsyncFunctionsV2(platform, ontology.rid);
  await assertFunctionValueTypes(platform);
  const sdk = createClient(server.url, ontology.rid, async () => token);
  await assertGeneratedQuerySdk(t, full, sdk);
  assert.equal(await sdk({ type: 'query', apiName: scopedName } as any).executeFunction({ price: 5 }), 5);
  const response = await fetch(new URL(`/api/v2/functions/queries/${globalName}/execute?preview=true&transactionId=foreign`, server.url), {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).errorName, 'OntologyTransactionNotFound');
  const duplicateVersion = new URL(`/api/v2/ontologies/${ontology.rid}/queries/${scopedName}/execute`, server.url);
  duplicateVersion.searchParams.append('version', '1.0.0');
  duplicateVersion.searchParams.append('version', '^1.0.0');
  const ambiguous = await fetch(duplicateVersion, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(ambiguous.status, 400);
  assert.equal((await ambiguous.json()).errorName, 'InvalidQueryVersion');
});
