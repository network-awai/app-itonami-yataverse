import * as fs from 'node:fs/promises';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { snapshotTypeMetadata } from './yataverse.mts';

export async function generateYataverseSdk(directory: string, rid: string) {
  const objectMetadata = snapshotTypeMetadata();
  await generateClientSdkVersionTwoPointZero({
    ontology: { rid, apiName: 'yataverse', displayName: 'Yataverse', description: 'Yataverse ontology' },
    objectTypes: {
      [objectMetadata.objectType.apiName]: objectMetadata,
    },
    actionTypes: {}, actionTypesFullMetadata: {}, queryTypes: {}, interfaceTypes: {},
    sharedPropertyTypes: {}, valueTypes: {},
  }, 'yataverse-sdk', fs, directory, 'module');
}
