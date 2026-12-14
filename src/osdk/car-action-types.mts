import { checkActionConstraints } from './action-constraints.mts';
import { checkInterfaceLinkRule, isInterfaceLinkRule } from './interface-link-actions.mts';
import type { InterfaceLinkDeclaration } from './interface-sets.mts';
import { interfaceFieldName } from './interface-field.mts';
import { actionInterfaceName, isInterfaceActionRule, isLinkActionRule, type WireDataType, type ActionRuleModel, type ActionTypeModel } from './model.mts';
import { parseOntologyType } from '../ontology-sql-types.mts';

type CarObjectType = { key: string[]; attributes?: Record<string, unknown> };
type CarRelation = { sourceObjectType: string; targetObjectType: string };
const record = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const safeName = (name: unknown): name is string => typeof name === 'string'
  && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(name)
  && !['__proto__', 'prototype', 'constructor'].includes(name);

/** Validate the compiled OSDK Action model against the types declared in this CAR. */
export function validateCarActionTypes(input: unknown, objectTypes: ReadonlyMap<string, CarObjectType>,
  relations: ReadonlyMap<string, CarRelation>,
  interfaces: ReadonlyMap<string, { properties: Record<string, string>; links?: Record<string, InterfaceLinkDeclaration> }> = new Map()): Record<string, ActionTypeModel> {
  if (input === undefined) return {};
  if (!record(input) || Object.keys(input).length > 128) throw new Error('expected at most 128 action definitions');
  return Object.fromEntries(Object.entries(input).map(([name, action]) => {
    if (!safeName(name) || !record(action) || action.apiName !== name || typeof action.displayName !== 'string'
        || (action.description !== undefined && typeof action.description !== 'string')
        || !record(action.parameters) || !Array.isArray(action.parameterOrdering)
        || !Array.isArray(action.rules) || action.rules.length > 64 || !Array.isArray(action.criteria)
        || (action.execution === 'staged' ? action.rules.length !== 0 : action.execution !== undefined || !action.rules.length)) {
      throw new Error(`invalid Action definition ${name}`);
    }
    const parameterNames = Object.keys(action.parameters);
    if (parameterNames.length > 64 || action.parameterOrdering.length !== parameterNames.length
        || new Set(action.parameterOrdering).size !== parameterNames.length
        || action.parameterOrdering.some(key => typeof key !== 'string' || !Object.hasOwn(action.parameters, key))) {
      throw new Error(`invalid parameter ordering for ${name}`);
    }
    for (const [key, parameter] of Object.entries(action.parameters)) {
      if (!safeName(key) || !record(parameter) || !record(parameter.dataType) || typeof parameter.dataType.type !== 'string'
          || typeof parameter.required !== 'boolean'
          || (parameter.allowedValues !== undefined && (!Array.isArray(parameter.allowedValues)
            || parameter.allowedValues.some(value => !['string', 'number', 'boolean'].includes(typeof value))))) {
        throw new Error(`invalid Action parameter ${name}.${key}`);
      }
    }
    const earlier = new Map<string, WireDataType>();
    for (const key of action.parameterOrdering) {
      const entry = action.parameters[key];
      checkActionConstraints(entry, earlier, name + '.' + key);
      earlier.set(key, entry.dataType);
    }
    const parameter = (name: string) => safeName(name) && Object.hasOwn(action.parameters, name) && action.parameters[name];
    const supportedRelation = (rid: string) => {
      const relation = relations.get(rid);
      return relation && objectTypes.get(relation.sourceObjectType)?.key.length === 1
        && objectTypes.get(relation.targetObjectType)?.key.length === 1 ? relation : undefined;
    };
    const createdKeys = new Map<string, Set<string>>();
    function linkEndpoint(name: string, type: string): boolean {
      const param = parameter(name);
      if (!param?.required) return false;
      if (param.dataType.type === 'object') return param.dataType.objectTypeApiName === type;
      const objectType = objectTypes.get(type)!;
      const keyType = parseOntologyType(String(objectType.attributes?.[objectType.key[0]] ?? 'string')).type;
      return createdKeys.get(type)?.has(name) === true && param.dataType.type === keyType;
    }
    for (const rule of action.rules as ActionRuleModel[]) {
      if (!record(rule)) throw new Error(`invalid Action rule in ${name}`);
      if (rule.type === 'applyScenario') {
        const scenario = parameter(rule.scenarioParameter);
        const links = rule.linkTypes;
        if (!scenario || scenario.dataType.type !== 'scenarioReference' || !Array.isArray(rule.objectTypes)
            || (!rule.objectTypes.length && !links?.length) || new Set(rule.objectTypes).size !== rule.objectTypes.length
            || rule.objectTypes.some(type => objectTypes.get(type)?.key.length !== 1)
            || (links !== undefined && (!Array.isArray(links) || new Set(links).size !== links.length
              || links.some(rid => !supportedRelation(rid))))
            || Object.keys(rule).some(key => !['type', 'scenarioParameter', 'objectTypes', 'linkTypes'].includes(key))) {
          throw new Error(`invalid Apply Scenario rule in ${name}`);
        }
        continue;
      }
      if (isInterfaceLinkRule(rule)) {
        checkInterfaceLinkRule(rule, action.parameters, interfaces.get(rule.interfaceType), name);
        continue;
      }
      if (isLinkActionRule(rule)) {
        const relation = supportedRelation(rule.relationRid);
        if (!relation || !linkEndpoint(rule.sourceParameter, relation.sourceObjectType)
            || !linkEndpoint(rule.targetParameter, relation.targetObjectType)
            || Object.keys(rule).some(key => !['type', 'relationRid', 'sourceParameter', 'targetParameter'].includes(key))) {
          throw new Error(`invalid Link Action rule in ${name}`);
        }
        continue;
      }
      if (isInterfaceActionRule(rule)) {
        const target = parameter(rule.objectParameter);
        const iface = interfaces.get(rule.interfaceType);
        if (!iface || !target || actionInterfaceName(target.dataType) !== rule.interfaceType
            || (rule.type === 'addInterface') !== (target.dataType.type === 'objectType')
            || !record(rule.propertyValues) || (rule.type === 'deleteInterface') !== (Object.keys(rule.propertyValues).length === 0)
            || Object.keys(rule).some(key => !['type', 'interfaceType', 'objectParameter', 'propertyValues'].includes(key))) {
          throw new Error(`invalid interface Action target in ${name}`);
        }
        const fields = new Set<string>();
        for (const [key, source] of Object.entries(rule.propertyValues)) {
          const field = interfaceFieldName(key, { apiName: rule.interfaceType, properties: iface.properties });
          if (!safeName(key) || !Object.hasOwn(iface.properties, field) || fields.has(field) || !record(source)
              || !((source.type === 'parameterId' && parameter(source.parameterId))
              || (source.type === 'staticValue' && Object.hasOwn(source, 'value'))
              || (source.type === 'uniqueIdentifier' && typeof source.linkId === 'string' && source.linkId
                && iface.properties[field] === 'string')
              || (source.type === 'currentTime' && iface.properties[field] === 'timestamp'))) {
            throw new Error(`invalid interface Action property assignment ${name}.${key}`);
          }
          fields.add(field);
        }
        continue;
      }
      if (!['addObject', 'modifyObject', 'deleteObject'].includes(rule.type)) {
        throw new Error(`unsupported CAR Action rule in ${name}`);
      }
      const type = objectTypes.get(rule.objectType);
      if (!type || type.key.length !== 1 || !record(rule.propertyValues)) throw new Error(`invalid Action object type in ${name}`);
      if (rule.type !== 'addObject') {
        const parameter = rule.objectParameter && Object.hasOwn(action.parameters, rule.objectParameter) && action.parameters[rule.objectParameter];
        if (!parameter || parameter.dataType.type !== 'object' || parameter.dataType.objectTypeApiName !== rule.objectType) {
          throw new Error(`invalid Action object parameter in ${name}`);
        }
      }
      if ((rule.type === 'addObject' && !Object.hasOwn(rule.propertyValues, type.key[0]))
          || (rule.type === 'deleteObject' && Object.keys(rule.propertyValues).length !== 0)) {
        throw new Error(`invalid Action property assignments in ${name}`);
      }
      for (const [property, source] of Object.entries(rule.propertyValues)) {
        if (!safeName(property) || property === 'connectorId' || !(type.key.includes(property) || Object.hasOwn(type.attributes ?? {}, property))
            || !record(source) || !((source.type === 'parameterId' && Object.hasOwn(action.parameters, source.parameterId))
            || (source.type === 'staticValue' && Object.hasOwn(source, 'value'))
            || (source.type === 'uniqueIdentifier' && typeof source.linkId === 'string' && source.linkId.length > 0
              && (type.attributes?.[property] ?? 'string') === 'string')
            || (source.type === 'currentTime' && type.attributes?.[property] === 'timestamp'))) {
          throw new Error(`invalid Action property assignment ${name}.${property}`);
        }
      }
      if (rule.type === 'addObject') {
        const key = rule.propertyValues[type.key[0]];
        if (key.type === 'parameterId') {
          const names = createdKeys.get(rule.objectType) ?? new Set();
          names.add(key.parameterId);
          createdKeys.set(rule.objectType, names);
        }
      }
    }
    for (const criterion of action.criteria) {
      if (!record(criterion) || !record(criterion.condition) || typeof criterion.condition.type !== 'string'
          || typeof criterion.failureMessage !== 'string' || criterion.origin !== 'ontology') {
        throw new Error(`invalid Action criterion in ${name}`);
      }
    }
    return [name, action as ActionTypeModel];
  }));
}
