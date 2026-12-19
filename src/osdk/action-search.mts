import { isInterfaceLinkRule } from './interface-link-actions.mts';
import { isInterfaceActionRule, isLinkActionRule, type ActionTypeModel, type OntologyModel, type WireDataType } from './model.mts';
import { linkTypeRid, objectTypeRid } from './object-wire.mts';
import { record } from './object-set-validation.mts';
import { page } from './query.mts';
import { StoreError } from './store.mts';

export type ActionSearchMetadata = {
  apiName: string;
  rid: string;
  displayName?: string;
  description?: string;
  status?: string;
  parameters?: object;
};

type ActionSearchHit = {
  metadata: ActionSearchMetadata;
  action?: ActionTypeModel;
};
type Score = (hit: ActionSearchHit) => number;

const requestFields = new Set(['where', 'orderBy', 'fuzziness', 'pageSize', 'pageToken']);
const statuses = new Set(['EXPERIMENTAL', 'ACTIVE', 'DEPRECATED', 'EXAMPLE']);
const ruleNames = {
  ADD_OBJECT: 'addObject', MODIFY_OBJECT: 'modifyObject', DELETE_OBJECT: 'deleteObject',
  ADD_LINK: 'addLink', DELETE_LINK: 'deleteLink',
} as const;

function invalid(parameter: string): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionTypeSearchRequest', { parameter });
}

function unsupported(type: string): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedActionTypeSearchFilter', { type });
}

function oneEditApart(text: string, query: string): boolean {
  if (Math.abs(text.length - query.length) > 1) return false;
  let mismatch = 0;
  while (mismatch < text.length && text[mismatch] === query[mismatch]) mismatch++;
  const left = text.slice(mismatch);
  const right = query.slice(mismatch);
  if (left.length < right.length) return left === right.slice(1);
  if (left.length > right.length) return left.slice(1) === right;
  return left.length > 0 && (left.slice(1) === right.slice(1)
    || (left[0] === right[1] && left[1] === right[0] && left.slice(2) === right.slice(2)));
}

function stringPredicate(value: unknown, fuzzy: boolean) {
  if (!record(value) || Object.keys(value).length !== 2
      || (value.type !== 'exact' && value.type !== 'contains') || typeof value.value !== 'string'
      || value.value.length > 512 || (value.type === 'contains' && !value.value.trim())) invalid('where.value');
  const term = value.value;
  if (value.type === 'exact') return (text?: string) => text === term ? 3 : 0;
  const query = term.toLowerCase();
  const canFuzz = fuzzy && query.length >= 4 && /^[a-z0-9]+$/.test(query);
  return (text?: string) => {
    if (text === undefined) return 0;
    const lower = text.toLowerCase();
    if (lower === query) return 3;
    if (lower.includes(query)) return 2;
    // Local matching for short spelling differences. Foundry's analyzers are service-side.
    return canFuzz && (lower.match(/[a-z0-9]+/g) ?? []).some(word => oneEditApart(word, query)) ? 1 : 0;
  };
}

function referencesType(dataType: WireDataType, apiName: string): boolean {
  if (dataType.type === 'array' && record(dataType.subType) && typeof dataType.subType.type === 'string') {
    return referencesType(dataType.subType as WireDataType, apiName);
  }
  return (dataType.type === 'object' || dataType.type === 'objectSet')
    && (dataType.objectTypeApiName ?? dataType.objectApiName) === apiName;
}

function compileWhere(where: unknown, model: OntologyModel | undefined, fuzzy: boolean): Score {
  let terms = 0;
  function compile(value: unknown, depth: number): Score {
    if (++terms > 256 || depth > 24 || !record(value) || Object.keys(value).length !== 2 || typeof value.type !== 'string') {
      invalid('where');
    }
    const type = value.type;
    const filter = value.value;
    if (type === 'and' || type === 'or') {
      if (!Array.isArray(filter)) invalid('where.value');
      const children = filter.map(child => compile(child, depth + 1));
      return hit => {
        if (type === 'or') return children.reduce((max, child) => Math.max(max, child(hit)), 0);
        let total = 1;
        for (const child of children) {
          const score = child(hit);
          if (!score) return 0;
          total += score;
        }
        return total;
      };
    }
    switch (type) {
      case 'actionTypeApiName':
      case 'actionTypeDisplayName':
      case 'actionTypeDescription':
      case 'parameterName': {
        const score = stringPredicate(filter, fuzzy);
        if (type === 'actionTypeApiName') return hit => score(hit.metadata.apiName);
        if (type === 'actionTypeDisplayName') return hit => score(hit.metadata.displayName);
        if (type === 'actionTypeDescription') return hit => score(hit.metadata.description);
        return hit => Object.keys(hit.metadata.parameters ?? {}).reduce((max, name) => Math.max(max, score(name)), 0);
      }
      case 'actionTypeRid':
        if (typeof filter !== 'string' || !filter) invalid('where.value');
        return hit => Number(hit.metadata.rid === filter);
      case 'status':
        if (typeof filter !== 'string' || !statuses.has(filter)) invalid('where.value');
        return hit => Number(hit.metadata.status === filter);
      case 'logicRule': {
        if (typeof filter !== 'string') invalid('where.value');
        if (!Object.hasOwn(ruleNames, filter)) unsupported(type);
        const ruleType = ruleNames[filter as keyof typeof ruleNames];
        return hit => Number(hit.action?.rules.some(rule => rule.type === ruleType) ?? false);
      }
      case 'affectedLinkTypeRid': {
        if (typeof filter !== 'string' || !filter) invalid('where.value');
        const linkIds = new Set(model?.links.filter(link => linkTypeRid(model, link) === filter).map(link => link.linkTypeId));
        return hit => Number(hit.action?.rules.some(rule => isLinkActionRule(rule) ? linkIds.has(rule.relationRid)
          : rule.type === 'applyScenario' && rule.linkTypes?.some(link => linkIds.has(link))) ?? false);
      }
      case 'affectedObjectTypeRid':
      case 'inputObjectTypeRid': {
        if (typeof filter !== 'string' || !filter) invalid('where.value');
        const apiName = model && Object.keys(model.objectTypes).find(name => objectTypeRid(model, name) === filter);
        return ({ action }) => {
          if (!apiName || !action) return 0;
          const affects = action.rules.some(rule => rule.type === 'applyScenario' ? rule.objectTypes.includes(apiName)
            : !isInterfaceActionRule(rule) && !isLinkActionRule(rule) && !isInterfaceLinkRule(rule) && rule.objectType === apiName);
          return Number(affects || (type === 'inputObjectTypeRid'
            && Object.values(action.parameters).some(parameter => referencesType(parameter.dataType, apiName))));
        };
      }
      default:
        return unsupported(type);
    }
  }
  return where === undefined ? () => 1 : compile(where, 0);
}

function compare(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

export function searchActionTypes(
  model: OntologyModel | undefined, hits: ActionSearchHit[], body: unknown, pageContext: readonly unknown[],
) {
  if (!record(body) || Object.keys(body).some(field => !requestFields.has(field))) invalid('body');
  const { where, orderBy, fuzziness, pageSize = 500, pageToken } = body;
  if (typeof pageSize !== 'number') invalid('pageSize');
  if (pageToken !== undefined && (typeof pageToken !== 'string' || !pageToken)) invalid('pageToken');
  if (fuzziness !== undefined && (!record(fuzziness) || Object.keys(fuzziness).length !== 1
      || (fuzziness.type !== 'off' && fuzziness.type !== 'auto'))) invalid('fuzziness');
  let direction: string | undefined;
  if (orderBy !== undefined) {
    if (!record(orderBy) || orderBy.field !== 'actionTypeDisplayName'
        || Object.keys(orderBy).some(key => key !== 'field' && key !== 'direction')
        || (orderBy.direction !== undefined && orderBy.direction !== 'asc' && orderBy.direction !== 'desc')) invalid('orderBy');
    direction = orderBy.direction === 'desc' ? 'desc' : 'asc';
  }
  const fuzzy = !record(fuzziness) || fuzziness.type === 'auto';
  const score = compileWhere(where, model, fuzzy);
  const sorted = hits.map(hit => ({ hit, score: score(hit) })).filter(entry => entry.score > 0);
  sorted.sort((left, right) => {
    const a = left.hit.metadata, b = right.hit.metadata;
    const order = direction ? compare((a.displayName ?? a.apiName).toLowerCase(), (b.displayName ?? b.apiName).toLowerCase())
      * (direction === 'desc' ? -1 : 1) : right.score - left.score;
    return order || compare(a.apiName, b.apiName);
  });
  const context = [...pageContext, JSON.stringify(where, ['type', 'value']), direction, fuzzy, pageSize];
  return { ...page(sorted.map(entry => entry.hit.metadata), pageSize, pageToken, context), totalCount: String(sorted.length) };
}
