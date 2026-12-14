import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { OntologyValueTypes } from 'osdk-ontologies-293';
import type { createPlatformClient } from '@osdk/client';
import { currentValueType, foreignValueTypeRid, previousValueType, valueTypeRid } from './function-value-types-model.mts';
import { preview } from './functions-query-model.mts';

const sdk = createRequire(import.meta.resolve('@osdk/client'));
export const ValueType = await import(sdk.resolve('@osdk/foundry.functions/ValueType'));
export const VersionId = await import(sdk.resolve('@osdk/foundry.functions/VersionId'));

export async function assertOntologyValueTypes(client: ReturnType<typeof createPlatformClient>,
  ontology: string, metadata: unknown) {
  const { baseType, versionId: _internal, ...value } = currentValueType;
  const expected = { ...value, fieldType: baseType };
  assert.deepEqual(await OntologyValueTypes.list(client, ontology, preview), { data: [expected] });
  assert.deepEqual(await OntologyValueTypes.get(client, ontology, value.apiName, preview), expected);
  assert.deepEqual(metadata, { [value.apiName]: expected });
  await assert.rejects(OntologyValueTypes.list(client, ontology, {}),
    { statusCode: 400, errorName: 'PreviewModeRequired' });
  for (const name of ['Missing', 'constructor', 'toString']) {
    await assert.rejects(OntologyValueTypes.get(client, ontology, name, preview),
      { statusCode: 404, errorName: 'ValueTypeNotFound' });
  }
}

export async function assertFunctionValueTypes(client: ReturnType<typeof createPlatformClient>) {
  assert.deepEqual(await ValueType.get(client, valueTypeRid, preview), currentValueType);
  assert.deepEqual(await VersionId.get(client, valueTypeRid, previousValueType.versionId, preview), previousValueType);
  assert.deepEqual(await VersionId.get(client, valueTypeRid, currentValueType.versionId, preview), currentValueType);
  await assert.rejects(ValueType.get(client, valueTypeRid, {}), { statusCode: 400, errorName: 'PreviewModeRequired' });
  await assert.rejects(ValueType.get(client, foreignValueTypeRid, preview), {
    statusCode: 404, errorName: 'ValueTypeNotFound', parameters: { valueTypeRid: foreignValueTypeRid },
  });
  await assert.rejects(VersionId.get(client, foreignValueTypeRid, previousValueType.versionId, preview), {
    statusCode: 404, errorName: 'VersionIdNotFound',
    parameters: { valueTypeRid: foreignValueTypeRid, versionIdVersionId: previousValueType.versionId },
  });
  await assert.rejects(VersionId.get(client, valueTypeRid, previousValueType.version, preview), {
    statusCode: 404, errorName: 'VersionIdNotFound',
    parameters: { valueTypeRid, versionIdVersionId: previousValueType.version },
  });
}
