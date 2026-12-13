import type { ActionParameterModel, ActionRuleModel, LinkModel, WireDataType } from './model.mts';
import type { InterfaceLinkDeclaration, InterfaceScope } from './interface-sets.mts';
import type { PrimaryKey } from './store.mts';

export interface InterfaceLinkRule {
  type: 'addInterfaceLink' | 'deleteInterfaceLink';
  interfaceType: string;
  interfaceLink: string;
  sourceParameter: string;
  targetParameter: string;
}

export function isInterfaceLinkRule(rule: ActionRuleModel): rule is InterfaceLinkRule {
  return rule.type === 'addInterfaceLink' || rule.type === 'deleteInterfaceLink';
}

type Declared = { links?: Record<string, InterfaceLinkDeclaration> };
type Json = Record<string, any>;

export function checkInterfaceLinkRule(rule: InterfaceLinkRule, parameters: Record<string, ActionParameterModel>,
  iface: Declared | undefined, action: string) {
  const parameter = (key: string) => typeof key === 'string' && Object.hasOwn(parameters, key) ? parameters[key] : undefined;
  const source = parameter(rule.sourceParameter);
  const target = parameter(rule.targetParameter);
  const link = iface?.links && Object.hasOwn(iface.links, rule.interfaceLink) ? iface.links[rule.interfaceLink] : undefined;
  const many = rule.type === 'addInterfaceLink' && link?.cardinality === 'MANY';
  const endpoint = many ? target?.dataType.subType as WireDataType : target?.dataType;
  if (!link || typeof rule.interfaceLink !== 'string' || link.linkedEntityApiName.type !== 'interfaceTypeApiName'
      || !source?.required || source.dataType.type !== 'interfaceObject'
      || source.dataType.interfaceTypeApiName !== rule.interfaceType
      || !target || (target.dataType.type === 'array') !== many || endpoint?.type !== 'interfaceObject'
      || endpoint.interfaceTypeApiName !== link.linkedEntityApiName.apiName
      || (rule.type === 'deleteInterfaceLink' && !target.required)
      || Object.keys(rule).some(k => !['type', 'interfaceType', 'interfaceLink', 'sourceParameter', 'targetParameter'].includes(k))) {
    throw new Error(`invalid interface link rule in ${action}`);
  }
}

// A Maker list parameter is one expression. Multiple source expressions or
// references to objects created by another rule need distinct execution plans.
export function makerLinkRule(add: boolean, body: Json, parameters: Record<string, ActionParameterModel>,
  catalog: ReadonlyMap<string, Declared>, action: string): InterfaceLinkRule {
  function existing(input: Json[]) {
    if (!Array.isArray(input) || input.length !== 1 || input[0]?.type !== 'existingObject'
        || typeof input[0].existingObject !== 'string') throw new Error(`invalid interface link endpoint in ${action}`);
    return input[0].existingObject;
  }
  const rule: InterfaceLinkRule = {
    type: add ? 'addInterfaceLink' : 'deleteInterfaceLink',
    interfaceType: body.interfaceTypeRid, interfaceLink: body.interfaceLinkTypeRid,
    sourceParameter: add ? existing(body.sourceObjects) : body.sourceObject,
    targetParameter: add ? existing(body.targetObjects) : body.targetObject,
  };
  checkInterfaceLinkRule(rule, parameters, catalog.get(rule.interfaceType), action);
  return rule;
}

export interface ResolvedLink {
  type: 'addLink' | 'deleteLink';
  link: LinkModel;
  sourceKey: PrimaryKey;
  targetKey: PrimaryKey;
}

type Reference = { objectTypeApiName: string; primaryKeyValue: PrimaryKey };

// The caller has coerced both keys and checked endpoint visibility. Match
// the concrete types as well, since different types may share a primary key.
export function resolveLinks(rule: InterfaceLinkRule, scope: InterfaceScope, source: Reference,
  target: Reference | Reference[] | null): ResolvedLink[] {
  const name = rule.interfaceLink;
  const definition = scope.links.get(name);
  if (!definition || !source) throw new Error('missing interface link');
  const sides = scope.linkMappings.get(name)?.get(source.objectTypeApiName) ?? [];
  const targets = target == null ? [] : Array.isArray(target) ? target : [target];
  if (!targets.length && (definition.required || rule.type === 'deleteInterfaceLink')) {
    throw new Error('missing interface link target');
  }
  return targets.map(to => {
    const matches = sides.filter(side => side.targetType === to.objectTypeApiName);
    if (matches.length !== 1) throw new Error('expected a unique implementing link');
    return {
      type: rule.type === 'addInterfaceLink' ? 'addLink' : 'deleteLink',
      link: matches[0], sourceKey: source.primaryKeyValue, targetKey: to.primaryKeyValue,
    };
  });
}
