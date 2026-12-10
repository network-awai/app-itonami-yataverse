import type { ActionRuleModel, ActionTypeModel } from './model.mts';

type CarObjectType = { key: string[]; attributes?: Record<string, unknown> };
const record = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const safeName = (name: unknown): name is string => typeof name === 'string'
  && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(name)
  && !['__proto__', 'prototype', 'constructor'].includes(name);

/** Validate the compiled OSDK Action model against the types declared in this CAR. */
export function validateCarActionTypes(input: unknown, objectTypes: ReadonlyMap<string, CarObjectType>): Record<string, ActionTypeModel> {
  if (input === undefined) return {};
  if (!record(input) || Object.keys(input).length > 128) throw new Error('expected at most 128 action definitions');
  return Object.fromEntries(Object.entries(input).map(([name, action]) => {
    if (!safeName(name) || !record(action) || action.apiName !== name || typeof action.displayName !== 'string'
        || (action.description !== undefined && typeof action.description !== 'string')
        || !record(action.parameters) || !Array.isArray(action.parameterOrdering)
        || !Array.isArray(action.rules) || !action.rules.length || action.rules.length > 64 || !Array.isArray(action.criteria)) {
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
    for (const rule of action.rules as ActionRuleModel[]) {
      if (!record(rule)) throw new Error(`invalid Action rule in ${name}`);
      if (rule.type === 'applyScenario') {
        const parameter = safeName(rule.scenarioParameter) && Object.hasOwn(action.parameters, rule.scenarioParameter)
          && action.parameters[rule.scenarioParameter];
        if (!parameter || parameter.dataType.type !== 'scenarioReference' || !Array.isArray(rule.objectTypes)
            || !rule.objectTypes.length || new Set(rule.objectTypes).size !== rule.objectTypes.length
            || rule.objectTypes.some(type => objectTypes.get(type)?.key.length !== 1)
            || Object.keys(rule).some(key => !['type', 'scenarioParameter', 'objectTypes'].includes(key))) {
          throw new Error(`invalid Apply Scenario rule in ${name}`);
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
            || (source.type === 'staticValue' && Object.hasOwn(source, 'value')))) {
          throw new Error(`invalid Action property assignment ${name}.${property}`);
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
