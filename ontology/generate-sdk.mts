import { generateCheckedSdk } from '../src/osdk/generate-sdk.mts';
import { countSnapshotQuads, forecastAwaiVmQuery, getAwaiVmUiPolicy, importCarAction, listAwaiPublicResources, snapshotTypeMetadata } from './yataverse.mts';

export async function generateYataverseSdk(directory: string, rid: string) {
  const objectMetadata = snapshotTypeMetadata();
  await generateCheckedSdk({
    ontology: { rid, apiName: 'yataverse', displayName: 'Yataverse', description: 'Yataverse ontology' },
    objectTypes: {
      [objectMetadata.objectType.apiName]: objectMetadata,
    },
    actionTypes: { [importCarAction.apiName]: importCarAction },
    actionTypesFullMetadata: { [importCarAction.apiName]: { actionType: importCarAction, fullLogicRules: [] } },
    queryTypes: {
      [countSnapshotQuads.apiName]: countSnapshotQuads,
      [forecastAwaiVmQuery.apiName]: forecastAwaiVmQuery,
      [listAwaiPublicResources.apiName]: listAwaiPublicResources,
      [getAwaiVmUiPolicy.apiName]: getAwaiVmUiPolicy,
    }, interfaceTypes: {},
    sharedPropertyTypes: {}, valueTypes: {},
  }, 'yataverse-sdk', directory);
}
