export const ontologySnapshot = {
  apiName: 'OntologySnapshot',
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

export function snapshotTypeMetadata() {
  const definition = ontologySnapshot;
  const objectType = {
    apiName: definition.apiName,
    displayName: definition.displayName,
    pluralDisplayName: definition.pluralDisplayName,
    description: definition.description,
    primaryKey: definition.primaryKeyPropertyApiName,
    titleProperty: definition.titlePropertyApiName,
    rid: 'ri.ontology.main.object-type.757da0ad-a7b6-4795-99fb-b8f61d5663a9',
    status: 'ACTIVE',
    icon: { type: 'blueprint', name: 'cube', color: '#106BA3' },
    aliases: [],
    datasources: [],
    properties: Object.fromEntries(Object.entries(definition.properties ?? {}).map(([name, property]) => [
      name,
      { apiName: name, displayName: property.displayName, dataType: { type: property.type } },
    ])),
  };
  return { objectType, linkTypes: [], implementsInterfaces: [], implementsInterfaces2: {}, sharedPropertyTypeMapping: {} };
}
