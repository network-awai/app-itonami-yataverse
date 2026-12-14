import type { ActionTypeV2 } from '@osdk/foundry.ontologies';
import { propertyTypeRid } from '../src/osdk/object-wire.mts';

export const ontologySnapshot = {
  apiName: 'OntologySnapshot',
  rid: 'ri.ontology.main.object-type.757da0ad-a7b6-4795-99fb-b8f61d5663a9',
  displayName: 'Ontology Snapshot',
  pluralDisplayName: 'Ontology Snapshots',
  description: 'Metadata from an explicitly published and CID-verified Yataverse snapshot.',
  primaryKeyPropertyApiName: 'basisCid',
  titlePropertyApiName: 'basisCid',
  properties: {
    basisCid: { type: 'string', displayName: 'Basis CID' },
    factCount: { type: 'integer', displayName: 'Fact Count' },
  },
} as const;

export const parentSnapshotLink = {
  apiName: 'parentSnapshot',
  displayName: 'Parent Snapshot',
  forward: false,
  objectTypeApiName: ontologySnapshot.apiName,
  linkTypeRid: 'ri.ontology.main.link-type.5e98e0d7-17ae-4f28-90ed-d37c9bfc0d1e',
  cardinality: 'ONE',
  status: 'ACTIVE',
} as const;

export function snapshotTypeMetadata() {
  const definition = ontologySnapshot;
  const objectType = {
    apiName: definition.apiName,
    displayName: definition.displayName,
    pluralDisplayName: definition.pluralDisplayName,
    description: definition.description,
    primaryKey: definition.primaryKeyPropertyApiName,
    titleProperty: definition.titlePropertyApiName,
    rid: definition.rid,
    status: 'ACTIVE',
    icon: { type: 'blueprint', name: 'cube', color: '#106BA3' },
    aliases: [],
    datasources: [],
    properties: Object.fromEntries(Object.entries(definition.properties ?? {}).map(([name, property]) => [
      name,
      { apiName: name, rid: propertyTypeRid(definition.rid, name), displayName: property.displayName, dataType: { type: property.type } },
    ])),
  };
  return { objectType, linkTypes: [parentSnapshotLink], implementsInterfaces: [], implementsInterfaces2: {}, sharedPropertyTypeMapping: {} };
}

export const countSnapshotQuads = {
  apiName: 'countSnapshotQuads',
  displayName: 'Count Snapshot Quads',
  description: 'Count RDF quads in the verified published Yataverse snapshot.',
  rid: 'ri.function-registry.main.function.10e1cf56-ba82-4b33-8fe9-b75a3273a429',
  version: '1.0.0',
  parameters: {
    basisCid: { dataType: { type: 'string' }, required: true },
  },
  output: { type: 'integer' },
  typeReferences: {},
} as const;

export const importCarAction: ActionTypeV2 = {
  apiName: 'importCar',
  displayName: 'Import CAR',
  description: 'Verify and store a content-addressed CAR archive using the Yataverse receipt protocol.',
  status: 'ACTIVE',
  rid: 'ri.actions.main.action-type.988f3a85-af14-474c-ac22-6b3bfb493a83',
  parameters: {
    carBase64: { displayName: 'CAR (base64)', dataType: { type: 'string' }, required: true, typeClasses: [] },
  },
  operations: [],
};

export const forecastAwaiVmQuery = {
  apiName: 'forecastAwaiVm',
  displayName: 'Forecast Awai VM Revenue',
  description: 'Estimate JPY revenue from explicitly supplied resource quantities, rates, demand and energy costs.',
  rid: 'ri.function-registry.main.function.1b0bc94e-efd7-4de5-adf8-99b1f8c34236',
  version: '1.0.0',
  parameters: {
    scenarioJson: { dataType: { type: 'string' }, required: true },
  },
  output: { type: 'string' },
  typeReferences: {},
} as const;

export const listAwaiPublicResources = {
  apiName: 'listAwaiPublicResources',
  displayName: 'List Awai Public Resources',
  description: 'Read the release resource registry of awai.network by canonical path prefix.',
  rid: 'ri.function-registry.main.function.039451ab-7a78-417a-9a04-81b16675c0f2',
  version: '1.0.0',
  parameters: {
    pathPrefix: { dataType: { type: 'string' }, required: true },
  },
  output: { type: 'string' },
  typeReferences: {},
} as const;

export const getAwaiVmUiPolicy = {
  apiName: 'getAwaiVmUiPolicy',
  displayName: 'Get Awai VM UI Policy',
  description: 'Return the versioned limits, headroom thresholds, and earnings states for the Awai VM UI.',
  rid: 'ri.function-registry.main.function.e5a832a5-e460-4981-8e10-1956424a07cf',
  version: '1.0.0',
  parameters: {},
  output: { type: 'string' },
  typeReferences: {},
} as const;
