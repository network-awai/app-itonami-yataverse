import type { WireDataType } from '../../src/osdk/model.mts';
import { supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { objectTypeRid, propertyTypeRid, wireObject } from '../../src/osdk/object-wire.mts';
import { evaluateObjectSet, objectRid, order } from '../../src/osdk/query.mts';
import { StoreError, type PrimaryKey } from '../../src/osdk/store.mts';
import type { PlannedVariable } from './foundry-aip-studio-variables.mts';
import { prepareTextNeighbors, searchByText, type QueryEmbedding } from './foundry-text-nearest-neighbors.mts';

export type ObjectSetInput = { type: 'objectSet'; objectSet: Record<string, unknown>; ontology: string };
export type ObjectSource = { objectType: string; objectSet?: Record<string, unknown>; properties?: string[]; limit?: number;
  parameter?: string; outputParameter?: string; semanticSearch?: { property: string; similarityThreshold?: number } };
type SemanticQuery = { text: string; signal: AbortSignal };
type LookupObjectSet = (source: ObjectSource) => ObjectSetInput | undefined;
export type ObjectContext = { objectRids: string[]; propertyTypeRids: string[] };
export type ObjectOverride = ObjectContext & { type: 'objectContext' };
export type ObjectReference = { objectRid: string; objectType: string; properties: Record<string, unknown> };
export type ContextIdentity = { agentRid: string; sessionRid: string };
export type ObjectAccess = {
  context: Parameters<typeof evaluateObjectSet>[1];
  resolve: (set: Record<string, unknown>) => Promise<Record<string, unknown>>;
  embed: QueryEmbedding;
};
export type OpenObjectAccess = () => Promise<ObjectAccess>;

const maxObjects = 32;
const maxSources = 8;
const apiName = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const unprintable = new Set(['vector', 'mediaReference', 'attachment', 'timeSeries', 'geotimeSeries', 'cipherText']);
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'AipStudioUnavailable');
const invalidOverride = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field: 'contextsOverride' });

export function printableStudioProperty(type: WireDataType): boolean {
  if (unprintable.has(type.type)) return false;
  if (type.type === 'array' && type.subType && typeof type.subType === 'object' && 'type' in type.subType) {
    return printableStudioProperty(type.subType as WireDataType);
  }
  return type.structFieldTypes?.every(field => printableStudioProperty(field.dataType)) ?? true;
}

function validNames(values: unknown, limit: number) {
  return Array.isArray(values) && values.length <= limit && new Set(values).size === values.length
    && values.every(value => typeof value === 'string' && apiName.test(value));
}

function validateSources(config?: ObjectSource[]): ObjectSource[] {
  if (config === undefined) return [];
  if (!Array.isArray(config) || config.length > maxSources || config.some(source => !source
      || typeof source.objectType !== 'string' || !apiName.test(source.objectType)
      || (source.parameter !== undefined && (typeof source.parameter !== 'string' || !apiName.test(source.parameter)))
      || (source.objectSet !== undefined && !supportsObjectSet(source.objectSet))
      || (source.properties !== undefined && !validNames(source.properties, 64))
      || (source.outputParameter !== undefined && (typeof source.outputParameter !== 'string' || !apiName.test(source.outputParameter)))
      || (source.semanticSearch !== undefined && (!source.semanticSearch || typeof source.semanticSearch.property !== 'string'
        || !apiName.test(source.semanticSearch.property) || (source.semanticSearch.similarityThreshold !== undefined
          && !Number.isFinite(source.semanticSearch.similarityThreshold))))
      || (source.limit !== undefined && (!Number.isInteger(source.limit) || source.limit < 1 || source.limit > maxObjects)))) {
    throw unavailable();
  }
  return config;
}

export function validObjectOverride(value: Record<string, unknown>): value is Record<string, unknown> & ObjectOverride {
  const ids = (list: unknown, max: number) => Array.isArray(list) && list.length > 0 && list.length <= max
    && new Set(list).size === list.length && list.every(rid => typeof rid === 'string' && rid.length <= 1024);
  return value.type === 'objectContext' && ids(value.objectRids, maxObjects) && ids(value.propertyTypeRids, 64);
}

async function prepareSource(source: ObjectSource, access: ObjectAccess, identity: ContextIdentity,
  input?: ObjectSetInput, semantic?: SemanticQuery) {
  const model = access.context.store.model;
  if (!Object.hasOwn(model.objectTypes, source.objectType)) {
    throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeIdsNotFound', { ...identity, objectTypeIds: [source.objectType] });
  }
  const type = model.objectTypes[source.objectType];
  const properties = source.properties ?? Object.keys(type.properties).filter(name => printableStudioProperty(type.properties[name].dataType));
  if (properties.some(name => !Object.hasOwn(type.properties, name) || !printableStudioProperty(type.properties[name].dataType))) {
    throw unavailable();
  }
  const typeRid = objectTypeRid(model, source.objectType);
  const namedProperties = new Map(properties.map(name => [propertyTypeRid(typeRid, name), name]));
  const set = await access.resolve(source.objectSet ?? { type: 'base', objectType: source.objectType });
  if (semantic) await prepareTextNeighbors(set, access.context, access.embed, semantic.signal);
  const result = evaluateObjectSet(set, access.context);
  if (result.scope || Array.from(result.types).some(name => name !== source.objectType)) throw unavailable();

  let eligible = result.hits;
  let relevance = result.hasRelevance;
  if (input) {
    const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameter', { ...identity, parameter: source.parameter });
    if (input.ontology !== model.rid && input.ontology !== model.apiName) throw invalid();
    const userSet = await access.resolve(input.objectSet);
    if (semantic) await prepareTextNeighbors(userSet, access.context, access.embed, semantic.signal);
    const userResult = evaluateObjectSet(userSet, access.context);
    if (userResult.scope || Array.from(userResult.types).some(name => name !== source.objectType)) throw invalid();
    const allowed = new Set(result.hits.map(hit => objectRid(model, hit.type, hit.row[type.primaryKey] as PrimaryKey)));
    eligible = userResult.hits.filter(hit => allowed.has(objectRid(model, hit.type, hit.row[type.primaryKey] as PrimaryKey)));
    relevance = userResult.hasRelevance;
  }
  const limit = source.limit ?? 10;
  if (semantic && source.semanticSearch) {
    const { property, similarityThreshold } = source.semanticSearch;
    const ranked = await searchByText({ propertyIdentifier: { type: 'property', apiName: property },
      numNeighbors: limit, similarityThreshold, query: { type: 'text', value: semantic.text } },
    { ...result, hits: eligible }, access.context, access.embed, semantic.signal);
    eligible = ranked.hits;
    relevance = ranked.hasRelevance;
  }
  const ranked = order(eligible, model, relevance ? { orderType: 'relevance' } : undefined);
  const byRid = new Map(ranked.map(hit => [objectRid(model, hit.type, hit.row[type.primaryKey] as PrimaryKey), hit]));

  function project(objectRids: string[], propertyTypeRids: string[]) {
    const selected = propertyTypeRids.map(rid => namedProperties.get(rid)!);
    const modelObjects = objectRids.map(rid => {
      const hit = byRid.get(rid)!;
      const wire = wireObject(model, hit.type, hit.row, selected, true);
      return { objectRid: rid, objectType: hit.type, properties: Object.fromEntries(
        selected.flatMap(name => Object.hasOwn(wire, name) ? [[name, wire[name]]] : [])) };
    });
    return { objectContext: { objectRids, propertyTypeRids }, modelObjects };
  }
  return {
    outputParameter: source.outputParameter,
    matches(selection: ObjectOverride) {
      return selection.objectRids.length <= limit && selection.objectRids.every(rid => byRid.has(rid))
        && selection.propertyTypeRids.every(rid => namedProperties.has(rid));
    },
    visible(selection: ObjectContext): ObjectContext {
      return { objectRids: selection.objectRids.filter(rid => byRid.has(rid)),
        propertyTypeRids: selection.propertyTypeRids.filter(rid => namedProperties.has(rid)) };
    },
    project,
    defaults: () => project(Array.from(byRid.keys()).slice(0, limit), Array.from(namedProperties.keys())),
  };
}

async function prepareSources(sources: ObjectSource[], open: OpenObjectAccess, identity: ContextIdentity, signal: AbortSignal,
  lookupSet?: LookupObjectSet, semantic?: SemanticQuery) {
  const available = sources.map(source => ({ source, input: lookupSet && lookupSet(source) }))
    .filter(({ source, input }) => !lookupSet || !source.parameter || input);
  if (!available.length) return [];
  signal.throwIfAborted();
  const access = await open();
  const prepared = [];
  for (const { source, input } of available) {
    signal.throwIfAborted();
    prepared.push(await prepareSource(source, access, identity, input, semantic));
  }
  return prepared;
}

export async function studioObjectHistory(config: ObjectSource[] | undefined, open: OpenObjectAccess, identity: ContextIdentity,
  signal: AbortSignal): Promise<(selections: ObjectContext[]) => ObjectContext[]> {
  let prepared;
  try {
    prepared = await prepareSources(validateSources(config), open, identity, signal);
  } catch (error) {
    if (error instanceof StoreError && (error.status === 403 || error.status === 404)) return () => [];
    throw error;
  }
  return selections => selections.flatMap(selection => {
    const best = prepared.map(source => source.visible(selection))
      .sort((a, b) => b.objectRids.length - a.objectRids.length || b.propertyTypeRids.length - a.propertyTypeRids.length)[0];
    return best?.objectRids.length ? [best] : [];
  });
}

export async function studioObjectContexts(config: ObjectSource[] | undefined, open: OpenObjectAccess, identity: ContextIdentity,
  signal: AbortSignal, lookupSet: LookupObjectSet, text: string, overrides?: ObjectOverride[]) {
  const sources = validateSources(config);
  if (overrides && overrides.length > sources.length) throw invalidOverride();
  const objectUpdates: PlannedVariable[] = [];
  if (!(overrides?.length ?? sources.length)) return { objectContexts: [], modelObjects: [], objectUpdates };
  const prepared = await prepareSources(sources, open, identity, signal, lookupSet, overrides ? undefined : { text, signal });
  if (!overrides) {
    const groups = prepared.flatMap(source => {
      const group = source.defaults();
      if (source.outputParameter) objectUpdates.push({
        parameter: source.outputParameter, type: 'objectSet', objectRids: group.objectContext.objectRids,
      });
      return group.objectContext.objectRids.length ? [group] : [];
    });
    return { objectContexts: groups.map(group => group.objectContext), modelObjects: groups.flatMap(group => group.modelObjects), objectUpdates };
  }
  const used = new Set<Awaited<ReturnType<typeof prepareSource>>>();
  const groups = overrides.map(selection => {
    const candidate = prepared.find(source => !used.has(source) && source.matches(selection));
    if (!candidate) throw new StoreError(404, 'NOT_FOUND', 'ObjectContextNotFound', identity);
    used.add(candidate);
    return candidate.project(selection.objectRids, selection.propertyTypeRids);
  });
  return { objectContexts: groups.map(group => group.objectContext), modelObjects: groups.flatMap(group => group.modelObjects), objectUpdates };
}
