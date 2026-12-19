import { createHash } from 'node:crypto';
import { resolveObjectType, type LinkModel, type ObjectTypeModel, type OntologyModel, type WireDataType } from './model.mts';
import { record, scalar } from './object-set-validation.mts';
import { linkTypeRid, objectTypeRid, propertyTypeRid } from './object-wire.mts';
import { page, traverse, type EvalContext, type ReadOntologyStore } from './query.mts';
import { pkKey, StoreError, type PrimaryKey } from './store.mts';
import { wirePrimaryKey } from './wire-values.mts';

const routes = {
  '/ontology-metadata/api/ontology/ontology/ontologies/load/all': 'ontologies',
  '/ontology-metadata/api/ontology/ontology/bulkLoadEntities': 'objectTypes',
  '/ontology-metadata/api/ontology/linkTypesForObjectTypes': 'linkTypes',
  '/object-set-service/api/bulk-links': 'links',
} as const;
type Route = typeof routes[keyof typeof routes];
type Identity = Pick<OntologyModel, 'id' | 'rid' | 'apiName' | 'displayName' | 'description'>;
type LinkSide = 'SOURCE' | 'TARGET';

export interface ConjureView {
  model: OntologyModel;
  store: ReadOntologyStore;
  followLink?: EvalContext['followLink'];
  revision: unknown;
  prepareSources?: (keys: readonly PrimaryKey[]) => Promise<ReadonlySet<string>>;
}

export interface ConjureOntology {
  identity: Identity;
  objectTypesByRid?: Readonly<Record<string, string>>;
  open: (typeName: string, branch: string | undefined, readLinks: boolean) => ConjureView | Promise<ConjureView>;
}

interface LinkDefinition {
  rid: string;
  forward?: LinkModel;
  reverse?: LinkModel;
}

export function conjureLinksRoute(path: string): Route | undefined {
  return Object.hasOwn(routes, path) ? routes[path as keyof typeof routes] : undefined;
}

export function conjureLinksMethod(route: Route): 'POST' | 'PUT' {
  return route === 'links' ? 'PUT' : 'POST';
}

function invalid(errorName = 'InvalidConjureRequest'): StoreError {
  return new StoreError(400, 'INVALID_ARGUMENT', errorName);
}

function defaultBranch(ontology: Identity): string {
  return `ri.branch..branch.yataverse.${ontology.id}`;
}

function currentVersion(ontology: Identity): string {
  return `${ontology.rid}:current`;
}

function propertyType(dataType: WireDataType): Record<string, unknown> {
  const type = dataType.type === 'any' ? 'string' : dataType.type;
  if (type === 'array') return { type, array: { subtype: propertyType(dataType.subType as WireDataType ?? { type: 'string' }), reducers: [] } };
  if (type === 'struct') return { type, struct: { structFields: (dataType.structFieldTypes ?? []).map(field => ({
    rid: field.rid, apiName: field.apiName, fieldType: propertyType(field.dataType), typeClasses: field.typeClasses,
  })) } };
  const { type: _, ...parameters } = dataType;
  if (type === 'string') return { type, string: { supportsExactMatching: true, isLongText: false } };
  return { type, [type]: parameters };
}

function propertyValueType(dataType: WireDataType): string {
  switch (dataType.type) {
    case 'short': case 'byte': return 'integer';
    case 'float': return 'double';
    default: return dataType.type;
  }
}

function objectTypeWire(model: OntologyModel, type: ObjectTypeModel) {
  const rid = objectTypeRid(model, type.apiName);
  const { apiName, status, displayName, pluralDisplayName, description, visibility } = type;
  return {
    rid, id: apiName, apiName, status,
    displayMetadata: { displayName, pluralDisplayName, description, visibility,
      icon: { type: 'blueprint', blueprint: { color: '#2D72D2', locator: 'cube' } } },
    primaryKeys: [propertyTypeRid(rid, type.primaryKey)],
    titlePropertyTypeRid: propertyTypeRid(rid, type.titleProperty),
    propertyTypes: Object.fromEntries(Object.entries(type.properties).map(([name, property]) => {
      const propertyRid = propertyTypeRid(rid, name);
      const { displayName = name, description, dataType } = property;
      return [propertyRid, { rid: propertyRid, id: name, apiName: name, type: propertyType(dataType),
        displayMetadata: { displayName, description, visibility: 'NORMAL' }, indexedForSearch: false, status, typeClasses: [] }];
    })),
    typeGroups: [], traits: { workflowObjectTypeTraits: {} },
    allImplementsInterfaces: {}, implementsInterfaces: [], implementsInterfaces2: [],
  };
}

function linkDefinitions(model: OntologyModel): LinkDefinition[] {
  const definitions = new Map<string, LinkModel[]>();
  for (const link of model.links) {
    if (!Object.hasOwn(model.objectTypes, link.sourceType) || !Object.hasOwn(model.objectTypes, link.targetType)) continue;
    const rid = linkTypeRid(model, link);
    const group = definitions.get(rid) ?? [];
    group.push(link);
    definitions.set(rid, group);
  }
  return [...definitions].map(([rid, group]) => {
    const reverse = group.find(link => link.pairSide === 'B' || link.cardinality === 'ONE');
    const forward = group.find(link => link !== reverse);
    return { rid, forward, reverse: reverse ?? group[1] };
  });
}

function linkMetadata(link: LinkModel | undefined) {
  const displayName = link?.displayName ?? '';
  return { apiName: link?.apiName,
    displayMetadata: { displayName, pluralDisplayName: displayName, visibility: link ? 'NORMAL' : 'HIDDEN' }, typeClasses: [] };
}

function locatorKey(model: OntologyModel, typeName: string) {
  return propertyTypeRid(objectTypeRid(model, typeName), model.objectTypes[typeName].primaryKey);
}

function linkWire(model: OntologyModel, { rid, forward, reverse }: LinkDefinition) {
  const a = objectTypeRid(model, forward?.sourceType ?? reverse!.targetType);
  const b = objectTypeRid(model, forward?.targetType ?? reverse!.sourceType);
  const id = (forward ?? reverse!).linkTypeId;
  const definition = reverse?.cardinality === 'ONE' ? {
    type: 'oneToMany',
    oneToMany: { objectTypeRidOneSide: a, objectTypeRidManySide: b,
      cardinalityHint: forward?.cardinality === 'ONE' ? 'ONE_TO_ONE' : 'ONE_TO_MANY',
      oneToManyLinkMetadata: linkMetadata(forward), manyToOneLinkMetadata: linkMetadata(reverse),
      oneSidePrimaryKeyToManySidePropertyMapping: {
        [locatorKey(model, reverse.targetType)]: propertyTypeRid(b, reverse.foreignKeyProperty),
      } },
  } : {
    type: 'manyToMany',
    manyToMany: { objectTypeRidA: a, objectTypeRidB: b,
      objectTypeAToBLinkMetadata: linkMetadata(forward), objectTypeBToALinkMetadata: linkMetadata(reverse),
      objectTypeAPrimaryKeyPropertyMapping: { [locatorKey(model, forward!.sourceType)]: `${rid}.property.a` },
      objectTypeBPrimaryKeyPropertyMapping: { [locatorKey(model, forward!.targetType)]: `${rid}.property.b` } },
  };
  return { rid, id, status: 'ACTIVE', definition };
}

function requestedBranch(ontology: Identity, branch: unknown): string | undefined {
  if (branch == null || branch === defaultBranch(ontology)) return undefined;
  if (typeof branch !== 'string' || !branch) throw invalid();
  return branch;
}

function ensureFields(value: Record<string, unknown>, fields: string[]) {
  if (Object.keys(value).some(name => !fields.includes(name))) throw invalid();
}

export async function serveConjureLinks(
  route: Route, body: unknown, ontologies: readonly ConjureOntology[], principal: unknown,
): Promise<Record<string, unknown>> {
  if (!record(body)) throw invalid();
  if (route === 'ontologies') {
    ensureFields(body, ['includeEmptyDefaultOntology', 'includeOntologiesWithDeletedProject']);
    return { ontologies: Object.fromEntries(ontologies.map(({ identity }) => [identity.rid, {
      apiName: identity.apiName, description: identity.description, displayName: identity.displayName,
      currentOntologyVersion: currentVersion(identity), defaultBranchRid: defaultBranch(identity),
    }])) };
  }

  const selectors = ontologies.map(ontology => ({ ontology, prefix: objectTypeRid(ontology.identity, '') }))
    .sort((a, b) => b.prefix.length - a.prefix.length);
  const opened = new Map<string, Promise<ConjureView>>();
  async function resolve(typeRid: string, rawBranch?: unknown, version?: string) {
    const match = selectors.find(({ ontology }) => ontology.objectTypesByRid && Object.hasOwn(ontology.objectTypesByRid, typeRid))
      ?? selectors.find(({ prefix }) => typeRid.startsWith(prefix));
    if (!match || (version !== undefined && version !== currentVersion(match.ontology.identity))) return undefined;
    const { ontology, prefix } = match;
    const branch = requestedBranch(ontology.identity, rawBranch);
    const apiName = ontology.objectTypesByRid?.[typeRid] ?? typeRid.slice(prefix.length);
    const key = JSON.stringify([ontology.identity.rid, branch, apiName]);
    let pending = opened.get(key);
    if (!pending) {
      pending = Promise.resolve(ontology.open(apiName, branch, route === 'links'));
      opened.set(key, pending);
    }
    const view = await pending;
    const type = Object.hasOwn(view.model.objectTypes, apiName) ? view.model.objectTypes[apiName] : undefined;
    return type && objectTypeRid(view.model, apiName) === typeRid ? { view, type, branch } : undefined;
  }

  if (route === 'objectTypes') {
    const unused = ['actionTypes', 'datasourceTypes', 'linkTypes', 'sharedPropertyTypes', 'interfaceTypes', 'typeGroups'];
    ensureFields(body, ['objectTypes', ...unused, 'loadRedacted', 'includeObjectTypesWithoutSearchableDatasources']);
    if (body.loadRedacted === true || unused.some(key => body[key] != null && (!Array.isArray(body[key]) || body[key].length))
      || !Array.isArray(body.objectTypes) || body.objectTypes.length > 100) throw invalid();
    const objectTypes = [];
    for (const request of body.objectTypes) {
      if (!record(request) || request.identifier?.type !== 'objectTypeRid' || typeof request.identifier.objectTypeRid !== 'string') throw invalid();
      const version = request.versionReference;
      if (version != null && (version.type !== 'ontologyVersion' || typeof version.ontologyVersion !== 'string')) throw invalid();
      const resolved = await resolve(request.identifier.objectTypeRid, undefined, version?.ontologyVersion);
      if (!resolved) {
        objectTypes.push(null);
        continue;
      }
      const { view, type } = resolved;
      objectTypes.push({ objectType: objectTypeWire(view.model, type), datasources: [], ontologyRid: view.model.rid,
        ontologyVersion: currentVersion(view.model), resolvedBranch: { type: 'default', default: { rid: defaultBranch(view.model) } } });
    }
    return { objectTypes, actionTypes: [], interfaceTypes: [], linkTypes: [], sharedPropertyTypes: [], typeGroups: [] };
  }
  if (route === 'linkTypes') {
    ensureFields(body, ['objectTypeVersions', 'objectTypeBranches', 'includeObjectTypesWithoutSearchableDatasources', 'loadRedacted']);
    if (body.loadRedacted === true || !record(body.objectTypeVersions) || !record(body.objectTypeBranches)
      || Object.keys(body.objectTypeVersions).length > 100) throw invalid();
    const linkTypes = [];
    for (const [rid, version] of Object.entries(body.objectTypeVersions)) {
      if (version != null && typeof version !== 'string') throw invalid();
      const resolved = await resolve(rid, body.objectTypeBranches[rid], version ?? undefined);
      if (!resolved) continue;
      const { view: { model }, type } = resolved;
      const links = linkDefinitions(model).filter(({ forward, reverse }) =>
        forward?.sourceType === type.apiName || reverse?.sourceType === type.apiName);
      linkTypes.push([rid, links.map(link => linkWire(model, link))]);
    }
    return { linkTypes: Object.fromEntries(linkTypes) };
  }

  return loadLinkPage(body, resolve, principal);
}

type ResolveType = (rid: string, branch?: unknown) => Promise<{
  view: ConjureView; type: ObjectTypeModel; branch: string | undefined;
} | undefined>;

async function loadLinkPage(body: Record<string, unknown>, resolve: ResolveType, principal: unknown) {
  ensureFields(body, ['linksRequests', 'objectSetContext', 'pageSize', 'pageToken', 'responseOptions']);
  const { objectSetContext: context, linksRequests, pageSize, pageToken, responseOptions } = body;
  if (!record(context) || !Array.isArray(linksRequests) || linksRequests.length > 100
    || typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 5_000
    || (pageToken != null && (!record(pageToken) || pageToken.type !== 'pageToken' || !pageToken.pageToken || typeof pageToken.pageToken !== 'string'))
    || (responseOptions != null && (!record(responseOptions) || responseOptions.includeUsageCost === true))) throw invalid();
  const unsupportedContext = ['forkRid', 'owningRid', 'reportUsage', 'snapshotId', 'workstateRid'];
  ensureFields(context, ['ontologyBranchRid', 'objectSetFilterContext', ...unsupportedContext]);
  if (unsupportedContext.some(field => context[field] != null)) throw invalid();
  if (context.objectSetFilterContext != null && (!record(context.objectSetFilterContext)
    || Object.keys(context.objectSetFilterContext).some(key => key !== 'parameterOverrides')
    || !record(context.objectSetFilterContext.parameterOverrides)
    || Object.keys(context.objectSetFilterContext.parameterOverrides).length)) throw invalid();

  const entries = [];
  let sourceCount = 0;
  for (const request of linksRequests) {
    if (!record(request) || request.objects?.type !== 'objects' || !Array.isArray(request.objects.objects)
      || !Array.isArray(request.directedLinkTypes) || request.directedLinkTypes.length > 50) throw invalid();
    sourceCount += request.objects.objects.length;
    if (sourceCount > 5_000) throw invalid('TooManyPrimaryKeys');
    for (const objectIdentifier of request.objects.objects) {
      const locator = objectIdentifier?.objectLocatorV2;
      if (objectIdentifier?.type !== 'objectLocatorV2' || typeof locator?.objectTypeRid !== 'string'
        || !record(locator.objectPrimaryKey) || Object.keys(locator.objectPrimaryKey).length !== 1) throw invalid('InvalidPrimaryKey');
      const resolved = await resolve(locator.objectTypeRid, context.ontologyBranchRid);
      if (!resolved) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound');
      const { view, type, branch } = resolved;
      const propertyRid = propertyTypeRid(locator.objectTypeRid, type.primaryKey);
      const valueType = propertyValueType(type.properties[type.primaryKey].dataType);
      const value = locator.objectPrimaryKey[propertyRid];
      if (!record(value) || ![type.properties[type.primaryKey].dataType.type, valueType].includes(value.type)
        || value[value.type] == null || !scalar(value[value.type])) throw invalid('InvalidPrimaryKey');
      const key = view.store.primaryKey(type.apiName, value[value.type]);
      const definitions = linkDefinitionsForView(view);
      const links = request.directedLinkTypes.map(directed => {
        if (!record(directed) || !['SOURCE', 'TARGET'].includes(directed.linkSide) || typeof directed.linkTypeRid !== 'string') throw invalid();
        const definition = definitions.get(directed.linkTypeRid);
        const link = directed.linkSide === 'SOURCE' ? definition?.forward : definition?.reverse;
        if (!link || link.sourceType !== type.apiName) throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound');
        return { link, rid: directed.linkTypeRid, side: directed.linkSide as LinkSide };
      });
      entries.push({ objectIdentifier, key, view, type, branch, links });
    }
  }
  const revisions = new Map();
  for (const { view, branch, type } of entries) revisions.set(`${view.model.rid}:${type.apiName}`, [branch, view.revision]);
  const { data, nextPageToken } = page(entries, pageSize, pageToken?.pageToken,
    [principal, [...revisions], linksRequests, context.ontologyBranchRid, pageSize]);
  const sourceKeys = new Map<ConjureView, PrimaryKey[]>();
  for (const { view, key } of data) {
    const keys = sourceKeys.get(view) ?? [];
    keys.push(key);
    sourceKeys.set(view, keys);
  }
  const sources = new Map<ConjureView, ReadonlySet<string>>();
  for (const [view, keys] of sourceKeys) {
    if (view.prepareSources) sources.set(view, await view.prepareSources(keys));
  }

  let remaining = 100_000;
  const results = data.map(({ objectIdentifier, key, view, type, links }) => {
    const prepared = sources.get(view);
    const source = prepared && !prepared.has(pkKey(key)) ? undefined : view.store.get(type.apiName, key);
    const values = [];
    if (source && remaining > 0) {
      for (const { link, rid, side } of links) {
        if (!remaining) break;
        const targetType = resolveObjectType(view.model, link.targetType);
        if (!targetType) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: link.targetType, linkType: link.apiName });
        const targetRid = objectTypeRid(view.model, targetType.apiName);
        const targetProperty = propertyTypeRid(targetRid, targetType.primaryKey);
        const valueType = propertyValueType(targetType.properties[targetType.primaryKey].dataType);
        for (const target of view.followLink ? view.followLink(link, source) : traverse(view.store, link, source)) {
          const targetKey = wirePrimaryKey(view.model, targetType.apiName, target[targetType.primaryKey] as PrimaryKey);
          const value = { type: valueType, [valueType]: targetKey };
          const targetLocator = { objectTypeRid: targetRid, objectPrimaryKey: { [targetProperty]: value } };
          const sides = [objectIdentifier.objectLocatorV2, targetLocator];
          if (side === 'TARGET') sides.reverse();
          const [a, b] = sides;
          const primaryKey = { [`${rid}.property.a`]: Object.values(a.objectPrimaryKey)[0],
            [`${rid}.property.b`]: Object.values(b.objectPrimaryKey)[0] };
          const version = createHash('sha256').update(JSON.stringify([view.revision, rid, primaryKey])).digest('base64url');
          values.push({ linkSide: side, link: { linkTypeRid: rid, primaryKey, version: { type: 'v1', v1: version },
            objectSideA: { objectLocatorV2: a }, objectSideB: { objectLocatorV2: b } } });
          if (--remaining === 0) break;
        }
      }
    }
    return { objectIdentifier, links: values };
  });
  return { results, ...(nextPageToken && { pageToken: { type: 'pageToken', pageToken: nextPageToken } }) };
}

const perViewLinks = new WeakMap<ConjureView, Map<string, LinkDefinition>>();

function linkDefinitionsForView(view: ConjureView) {
  let definitions = perViewLinks.get(view);
  if (!definitions) {
    definitions = new Map(linkDefinitions(view.model).map(link => [link.rid, link]));
    perViewLinks.set(view, definitions);
  }
  return definitions;
}
