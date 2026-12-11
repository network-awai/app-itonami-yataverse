import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { createPlatformClient } from '@osdk/client';
import { currentValueType, foreignValueTypeRid, previousValueType, valueTypeRid } from './function-value-types-model.mts';
import { preview } from './functions-query-model.mts';

const sdk = createRequire(import.meta.resolve('@osdk/client'));
export const ValueType = await import(sdk.resolve('@osdk/foundry.functions/ValueType'));
export const VersionId = await import(sdk.resolve('@osdk/foundry.functions/VersionId'));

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
