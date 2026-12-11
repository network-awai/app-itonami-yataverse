import { actionTypeFullMetadata, actionTypeRid, actionTypeV2 } from './actions.mts';
import { isLinkActionRule, type ActionTypeModel, type OntologyModel } from './model.mts';
import { record } from './object-set-validation.mts';
import { page } from './query.mts';
import { StoreError } from './store.mts';

type BatchField = 'actionType' | 'actionTypeRid';
type ActionWire = { apiName: string; rid: string };
type ActionMetadataRoute =
  | { kind: 'list'; method: 'GET'; full: boolean }
  | { kind: 'get'; method: 'GET'; key: string; field: BatchField; full: boolean }
  | { kind: 'batch'; method: 'POST'; field: BatchField; full: boolean };

export function actionMetadataRoute(parts: string[], method: string): ActionMetadataRoute | undefined {
  const [collection, name, suffix] = parts;
  if (collection === 'actionTypesFullMetadata' && parts.length === 1) {
    return { kind: 'list', method: 'GET', full: true };
  }
  if (collection !== 'actionTypes' || parts.length > 3) return;
  if (parts.length === 1) return { kind: 'list', method: 'GET', full: false };
  if (!name) return;
  if (suffix) {
    if (name === 'byRid') return { kind: 'get', method: 'GET', key: suffix, field: 'actionTypeRid', full: false };
    if (suffix === 'fullMetadata') return { kind: 'get', method: 'GET', key: name, field: 'actionType', full: true };
    return;
  }
  if (parts.length !== 2) return;
  if (method === 'POST' && name === 'getByRidBatch') {
    return { kind: 'batch', method: 'POST', field: 'actionTypeRid', full: false };
  }
  if (method === 'POST' && name === 'getFullMetadataBatch') {
    return { kind: 'batch', method: 'POST', field: 'actionType', full: true };
  }
  return { kind: 'get', method: 'GET', key: name, field: 'actionType', full: false };
}

export function actionMetadataQuery(url: URL, route: ActionMetadataRoute) {
  const allowed = new Set(['branch', 'sdkPackageRid', 'sdkVersion', 'preview']);
  if (route.kind === 'list') {
    allowed.add('pageSize');
    allowed.add('pageToken');
    if (route.full) allowed.add('objectTypeApiNames');
  }
  for (const [name, value] of url.searchParams) {
    if (!allowed.has(name) || !value || (name !== 'objectTypeApiNames' && url.searchParams.getAll(name).length !== 1)
      || (name === 'preview' && value !== 'true' && value !== 'false')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
    }
  }
  return [...new Set(url.searchParams.getAll('objectTypeApiNames'))].sort();
}

export function actionMetadataBatchKeys(body: unknown, field: BatchField) {
  const invalid = (parameter: string) =>
    new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBatchRequest', { parameter, maximumBatchSize: 100 });
  if (!record(body) || Object.keys(body).length !== 1 || !Array.isArray(body.requests)
      || body.requests.length < 1 || body.requests.length > 100) throw invalid('requests');
  return body.requests.map((request, index) => {
    if (!record(request) || Object.keys(request).length !== 1 || typeof request[field] !== 'string' || !request[field]) {
      throw invalid('requests[' + index + '].' + field);
    }
    return request[field] as string;
  });
}

function affects(model: OntologyModel, action: ActionTypeModel, types: ReadonlySet<string>) {
  const linkTouchesType = (linkIds: readonly string[]) =>
    model.links.some(link => linkIds.includes(link.linkTypeId) && (types.has(link.sourceType) || types.has(link.targetType)));
  return action.rules.some(rule => {
    if (rule.type === 'applyScenario') return rule.objectTypes.some(type => types.has(type)) || linkTouchesType(rule.linkTypes ?? []);
    if (isLinkActionRule(rule)) return linkTouchesType([rule.relationRid]);
    return types.has(rule.objectType);
  });
}

export function readActionMetadata(
  route: ActionMetadataRoute, url: URL, model: OntologyModel | undefined, builtIns: readonly ActionWire[],
  pageContext: readonly unknown[], orderByName: boolean, objectTypes: string[], keys: string[] = [],
) {
  const actions = new Map(Object.values(model?.actionTypes ?? {}).map(action => [action.apiName, action]));
  const builtInsByName = new Map(builtIns.map(action => [action.apiName, action]));
  const names = [...new Set([...actions.keys(), ...builtInsByName.keys()])];
  const byRid = (rid: string) => builtIns.find(action => action.rid === rid)?.apiName
    ?? names.find(name => !builtInsByName.has(name) && model && actionTypeRid(model, name) === rid);

  function wire(name: string, full: boolean) {
    const builtIn = builtInsByName.get(name);
    if (builtIn) return full ? undefined : builtIn;
    const action = actions.get(name);
    if (!model || !action) return undefined;
    if (!full) return actionTypeV2(model, action);
    if (action.execution !== 'staged') return actionTypeFullMetadata(model, action);
  }
  function lookup(key: string, field: BatchField, full: boolean) {
    const name = field === 'actionType' ? key : byRid(key);
    return name === undefined ? undefined : wire(name, full);
  }

  if (route.kind === 'get') {
    const result = lookup(route.key, route.field, route.full);
    if (!result) throw new StoreError(404, 'NOT_FOUND', 'ActionTypeNotFound', { [route.field]: route.key });
    return result;
  }
  if (route.kind === 'batch') {
    return { data: keys.flatMap(key => {
      const result = lookup(key, route.field, route.full);
      return result ? [result] : [];
    }) };
  }

  if (orderByName) names.sort((a, b) => a.localeCompare(b));
  const filtered = new Set(objectTypes);
  const items = names.flatMap(name => {
    const action = actions.get(name);
    if (filtered.size && (!model || !action || !affects(model, action, filtered))) return [];
    const result = wire(name, route.full);
    return result ? [result] : [];
  });
  const size = url.searchParams.get('pageSize');
  const context = route.full ? [...pageContext, objectTypes] : pageContext;
  return page(items, size ?? (route.full ? 500 : undefined), url.searchParams.get('pageToken'), context);
}
