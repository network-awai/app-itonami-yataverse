import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { registerHostedQueries } from '../../src/osdk/async-query.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertAsyncFunctionsV2, assertFunctionsV2, assertGeneratedQuerySdk, assertOntologyQueryCatalog, assertOntologyQueryVersions, globalName, priceFunctions, scopedName, sqlPriceFunction } from '../foundry/functions-query-fixture.mts';
import { ontologyValueTypes, registerFunctionValueTypes } from '../../src/osdk/function-value-types.mts';
import { assertFunctionValueTypes, assertOntologyValueTypes } from '../foundry/function-value-types-fixture.mts';
import { valueTypeCatalog } from '../foundry/function-value-types-model.mts';
import { deleteProbe } from './load.mts';

test('async function RID selection excludes unrelated versions with the same API name', () => {
  const source = priceFunctions('local').find(query => query.apiName === globalName && query.version === '1.2.0')!;
  const other = { ...source, version: '9.0.0', rid: 'ri.function-registry.main.function.other' };
  const catalog = registerHostedQueries([source, other]);
  const selector = { latestVersionResolution: 'SEMANTIC_VERSION' } as const;
  assert.equal(catalog.getByRid(['local'], source.rid, undefined, selector), source);
  assert.throws(() => catalog.getByRid(['local'], source.rid, undefined, { ...selector, version: '9.0.0' }),
    { errorName: 'QueryTypeNotFound' });
});

test('ontology value types project nested fields and omit Functions-only reference IDs', () => {
  const [base] = valueTypeCatalog('ontology');
  const [current] = base.versions;
  const version = {
    ...current,
    baseType: { type: 'struct', fields: [{ name: 'items', fieldType: { type: 'array',
      subType: { type: 'valueTypeReference', rid: 'private', versionId: 'hidden' } } }] },
    constraints: [{ type: 'struct', fields: { items: 'Code' } }, { type: 'nullable', value: 'NULLABLE' }],
  };
  const projected = ontologyValueTypes(registerFunctionValueTypes([{ ...base, versions: [version] }]), 'ontology');
  assert.deepEqual(projected[current.apiName].fieldType, { type: 'struct', fields: [
    { name: 'items', fieldType: { type: 'array', subType: { type: 'reference' } } },
  ] });
  assert.deepEqual(projected[current.apiName].constraints, [
    { type: 'struct', properties: { items: 'Code' } }, { type: 'unsupported', unsupportedType: 'nullable', params: {} },
  ]);
  const absent = registerFunctionValueTypes([{ ...base, versions: [{ ...current, baseType: undefined }] }]);
  assert.deepEqual(ontologyValueTypes(absent, 'ontology'), {});
  const duplicate = registerFunctionValueTypes([base, { ...base, versions: [{ ...current, rid: 'other' }] }]);
  assert.throws(() => ontologyValueTypes(duplicate, 'ontology'), { errorName: 'OntologyValueTypesUnavailable' });
});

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
  await assertOntologyValueTypes(platform, ontology.rid, full.valueTypes);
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
