import type { OntologyModel, PropertyModel, WireDataType } from './model.mts';
import { timeSeriesMetadataType } from './time-series.mts';

export type SharedProperty = PropertyModel & {
  rid?: string;
  typeClasses: { kind: string; name: string }[];
};
export type SharedCatalog = Record<string, SharedProperty>;

export function sharedMetadata(model: OntologyModel, apiName: string) {
  const catalog = model.sharedPropertyTypes;
  if (!catalog || !Object.hasOwn(catalog, apiName)) throw new Error(`unknown shared property ${apiName}`);
  const shared = catalog[apiName];
  return {
    apiName, rid: shared.rid ?? `ri.ontology.yataverse.shared-property-type.${model.id}.${apiName}`,
    displayName: shared.displayName ?? apiName,
    ...(shared.description ? { description: shared.description } : {}),
    dataType: timeSeriesMetadataType(shared.dataType), typeClasses: shared.typeClasses,
  };
}

export function checkSharedType(catalog: SharedCatalog, name: string, dataType: WireDataType, context: string) {
  if (!Object.hasOwn(catalog, name)) throw new Error(`unknown shared property ${name} on ${context}`);
  if (JSON.stringify(catalog[name].dataType) !== JSON.stringify(dataType)) {
    throw new Error(`incompatible shared property ${name} on ${context}`);
  }
}

export function sharedTypeClasses(input: unknown): SharedProperty['typeClasses'] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new Error('invalid shared property type classes');
  return input.map(entry => {
    if (typeof entry?.kind !== 'string' || typeof entry.name !== 'string') throw new Error('invalid shared property type class');
    return { kind: entry.kind, name: entry.name };
  });
}
