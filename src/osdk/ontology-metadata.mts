import type { ActionTypeV2 } from '@osdk/foundry.ontologies';
import { actionTypeFullMetadata, actionTypeV2 } from './actions.mts';
import { interfaceMetadata, type InterfaceScope } from './interface-sets.mts';
import type { OntologyModel } from './model.mts';
import { sharedMetadata } from './shared-properties.mts';
import { record } from './object-set-validation.mts';
import { fullMetadata, linkTypeSide, objectTypeRid, objectTypeV2 } from './object-wire.mts';
import { StoreError } from './store.mts';

export function metadataOptions(url: URL) {
  function flag(name: string) {
    const values = url.searchParams.getAll(name);
    if (!values.length || (values.length === 1 && values[0] === 'false')) return false;
    if (values.length === 1 && values[0] === 'true') return true;
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
  }
  return { actions: flag('includeActionTypeFullMetadata'), datasources: flag('includeDatasources') };
}

const selectionFields = ['objectTypes', 'linkTypes', 'actionTypes', 'interfaceTypes', 'queryTypes'] as const;
type MetadataField = typeof selectionFields[number];
export type MetadataSelection = Record<MetadataField, ReadonlySet<string>> & { includeActionTypeFullMetadata: boolean };

export function metadataSelection(body: unknown): MetadataSelection {
  const invalid = (parameter: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyMetadataRequest', { parameter });
  if (!record(body)) throw invalid('body');
  for (const name of Object.keys(body)) {
    if (!selectionFields.some(field => field === name) && name !== 'includeActionTypeFullMetadata') throw invalid(name);
  }
  const entries = selectionFields.map(name => {
    const names: unknown = body[name];
    if (!Array.isArray(names) || !names.every(value => typeof value === 'string' && value.length > 0)) throw invalid(name);
    return [name, new Set<string>(names)];
  });
  const include = body.includeActionTypeFullMetadata;
  if (include != null && typeof include !== 'boolean') throw invalid('includeActionTypeFullMetadata');
  return { ...Object.fromEntries(entries), includeActionTypeFullMetadata: include === true } as MetadataSelection;
}

export function objectBatchRoute(method: string, name?: string) {
  if (method !== 'POST') return undefined;
  if (name === 'getByRidBatch' || name === 'getFullMetadataBatch') return name;
}

// Resolve only names and RIDs visible to this principal, never the backing registry.
export function objectMetadataBatch(
  model: OntologyModel, interfaces: readonly InterfaceScope[],
  operation: NonNullable<ReturnType<typeof objectBatchRoute>>, url: URL, input: unknown,
  extra?: ReturnType<typeof fullMetadata>,
) {
  const full = operation === 'getFullMetadataBatch';
  const allowed = new Set(['branch', 'preview', 'sdkPackageRid', 'sdkVersion']);
  if (full) allowed.add('includeDatasources');
  for (const [parameter, value] of url.searchParams) {
    if (!allowed.has(parameter) || !value || url.searchParams.getAll(parameter).length !== 1
        || (parameter === 'preview' && value !== 'true')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter });
    }
  }
  const { datasources } = metadataOptions(url);
  const invalid = (parameter: string) =>
    new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', { parameter, maximumBatchSize: 100 });
  if (!record(input)) throw invalid('body');
  const { requests, includeLinkTypes } = input;
  if (!Array.isArray(requests) || requests.length > 100) throw invalid('requests');
  if (includeLinkTypes !== undefined && (!full || typeof includeLinkTypes !== 'boolean')) throw invalid('includeLinkTypes');
  const key = full ? 'objectType' : 'objectTypeRid';
  const keys = requests.map(item => {
    if (!record(item) || typeof item[key] !== 'string' || !item[key]) throw invalid(key);
    return item[key] as string;
  });
  const types = new Map(Object.values(model.objectTypes).map(type =>
    [full ? type.apiName : objectTypeRid(model, type.apiName), type] as const));
  const results = new Map<string, Record<string, unknown>>();
  for (const id of new Set(keys)) {
    const snapshot = extra && (full ? extra.objectType.apiName : extra.objectType.rid) === id ? extra : undefined;
    const type = types.get(id);
    if (!snapshot && !type) continue;
    if (!full) {
      results.set(id, snapshot ? snapshot.objectType : objectTypeV2(model, type!));
      continue;
    }
    const entry = snapshot ?? fullMetadata(model, type!, interfaces, { bulk: true });
    const linkTypes = includeLinkTypes ? entry.linkTypes
      .filter((link: JsonLink) => snapshot || Object.hasOwn(model.objectTypes, link.objectTypeApiName))
      .sort((a: JsonLink, b: JsonLink) => a.apiName.localeCompare(b.apiName)) : [];
    const objectType = { ...entry.objectType };
    if (datasources) objectType.datasources ??= [];
    results.set(id, { ...entry, objectType, linkTypes });
  }
  return { data: keys.flatMap(id => results.has(id) ? [results.get(id)!] : []) };
}

type JsonLink = { apiName: string; objectTypeApiName: string };

/** Resolve against the already authorized view. Never echo unknown or hidden object RIDs. */
export function outgoingLinkBatch(
  model: OntologyModel, input: unknown, extra?: { rid: string; links: { linkTypeRid: string }[] },
) {
  const invalid = (parameter: string) =>
    new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', { parameter, maximumBatchSize: 100 });
  if (!record(input)) throw invalid('body');
  const { requests = [], filterLinkTypeRids = [] } = input;
  if (!Array.isArray(requests) || requests.length > 100) throw invalid('requests');
  if (!Array.isArray(filterLinkTypeRids) || !filterLinkTypeRids.every(id => typeof id === 'string' && id)) {
    throw invalid('filterLinkTypeRids');
  }
  const requested = new Set<string>();
  for (const item of requests) {
    if (!record(item) || typeof item.objectTypeRid !== 'string' || !item.objectTypeRid) throw invalid('objectTypeRid');
    requested.add(item.objectTypeRid);
  }
  const filter = new Set<string>(filterLinkTypeRids);
  const include = (link: { linkTypeRid: string }) => !filter.size || filter.has(link.linkTypeRid);
  const data = new Map<string, Record<string, unknown>[]>();
  for (const name of Object.keys(model.objectTypes)) {
    const rid = objectTypeRid(model, name);
    if (requested.has(rid)) data.set(rid, []);
  }
  for (const link of model.links) {
    if (!Object.hasOwn(model.objectTypes, link.sourceType) || !Object.hasOwn(model.objectTypes, link.targetType)) continue;
    const links = data.get(objectTypeRid(model, link.sourceType));
    if (!links) continue;
    const side = linkTypeSide(model, link);
    if (!filter.size || filter.has(side.linkTypeRid)) links.push(side);
  }
  if (extra && requested.has(extra.rid)) data.set(extra.rid, extra.links.filter(include));
  return { data: Object.fromEntries(data) };
}

export function selectedQueryMetadata(
  requested: MetadataSelection['queryTypes'], lookup: (apiName: string, version?: string) => Record<string, unknown> | undefined,
) {
  return Object.fromEntries([...requested].flatMap(key => {
    const separator = key.lastIndexOf(':');
    const apiName = separator < 0 ? key : key.slice(0, separator);
    const suffix = separator < 0 ? undefined : key.slice(separator + 1);
    if (suffix === '' || (suffix === 'latest' && !apiName.includes(':'))) return [];
    try {
      const entry = lookup(apiName, suffix === 'latest' ? undefined : suffix);
      return entry ? [[key, { ...entry, typeReferences: entry.typeReferences ?? {} }]] : [];
    } catch (failure) {
      if (!(failure instanceof StoreError) || failure.errorName !== 'QueryTypeNotFound') throw failure;
      return [];
    }
  }));
}

export function ontologyFullMetadata(
  ontology: Record<string, unknown>, model: OntologyModel, interfaces: readonly InterfaceScope[],
  options: ReturnType<typeof metadataOptions>,
  extras: {
    objects?: Record<string, ReturnType<typeof fullMetadata>>;
    actions?: Record<string, ActionTypeV2>;
    queries?: Record<string, unknown>;
    valueTypes?: Record<string, unknown>;
  } = {},
  selection?: MetadataSelection,
) {
  const includes = (field: MetadataField, name: string) => !selection || selection[field].has(name);
  const actions = Object.values(model.actionTypes).filter(action => includes('actionTypes', action.apiName));
  const linkSources = new Set(selection ? model.links.filter(link => selection.linkTypes.has(link.apiName)).map(link => link.sourceType) : []);
  const objectTypes = {
    ...Object.fromEntries(Object.values(model.objectTypes)
      .filter(type => includes('objectTypes', type.apiName) || linkSources.has(type.apiName))
      .map(type => [type.apiName, fullMetadata(model, type, interfaces, { bulk: true })])),
    ...extras.objects,
  };
  if (selection) {
    for (const [name, entry] of Object.entries(objectTypes)) {
      if (selection.objectTypes.has(name)) continue;
      // A selected link needs its source object's metadata even if the object was not requested.
      const linkTypes = entry.linkTypes.filter((link: { apiName: string }) => selection.linkTypes.has(link.apiName));
      if (linkTypes.length) objectTypes[name] = { ...entry, linkTypes };
      else delete objectTypes[name];
    }
  }
  if (options.datasources) {
    for (const entry of Object.values(objectTypes)) entry.objectType.datasources ??= [];
  }
  const selectedInterfaces = interfaces.filter(scope => includes('interfaceTypes', scope.type.apiName));
  const referenced = new Set(Object.values(objectTypes).flatMap(type => Object.keys(type.sharedPropertyTypeMapping ?? {})));
  for (const scope of selectedInterfaces) for (const name of scope.shared?.keys() ?? []) referenced.add(name);
  const sharedPropertyTypes = Object.fromEntries(Object.keys(model.sharedPropertyTypes ?? {})
    .filter(name => !selection || referenced.has(name)).map(name => [name, sharedMetadata(model, name)]));
  return {
    ontology, objectTypes,
    actionTypes: {
      ...Object.fromEntries(actions.map(action => [action.apiName, actionTypeV2(model, action)])),
      ...Object.fromEntries(Object.entries(extras.actions ?? {}).filter(([name]) => includes('actionTypes', name))),
    },
    actionTypesFullMetadata: options.actions ? Object.fromEntries(actions
      .filter(action => action.execution !== 'staged')
      .map(action => [action.apiName, actionTypeFullMetadata(model, action)])) : {},
    queryTypes: extras.queries ?? {},
    interfaceTypes: Object.fromEntries(selectedInterfaces.map(scope => [scope.type.apiName, interfaceMetadata(scope)])),
    sharedPropertyTypes,
    valueTypes: extras.valueTypes ?? {},
  };
}
