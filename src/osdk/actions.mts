// applyAction for maker-defined action types: parameter validation,
// submission criteria (ontology IR conditions plus optional loopback
// overlays), and create / modify / delete object edits.
import { wirePrimaryKey } from './wire-values.mts';
import { compareSqlTimestamps, parseSqlTimestamp, SqlTimestamp } from '../ontology-sql-datetime.mts';
import { actionInterfaceName, isInterfaceActionRule, type InterfaceActionRuleModel, isLinkActionRule, type ActionDefault,
  type ActionTypeModel, type ApplyScenarioRuleModel, type IrCondition, type LinkActionRuleModel, type OntologyModel, type ValueSource, type WireDataType } from './model.mts';
import { type OntologyStore, StoreError, coerceValue, type Change, type Edit, type PrimaryKey, type Row } from './store.mts';
import { validDatetime } from './action-datetime.mts';
import { constraintFailures, optionList, parameterValidation } from './action-constraints.mts';
import { attachmentCardinality, isAttachmentRid } from './attachment-values.mts';
import { isInterfaceLinkRule, resolveLinks, type InterfaceLinkRule, type ResolvedLink } from './interface-link-actions.mts';
import { interfaceFieldName } from './interface-field.mts';
import { requireInterface, type InterfaceScope } from './interface-sets.mts';
import { parseObjectRid } from './query.mts';
import { isScenarioRid } from './scenario-wire.mts';

type Json = Record<string, any>;
type ActionReadStore = Pick<OntologyStore, 'model' | 'get' | 'primaryKey' | 'type'>;

export interface ParameterResult {
  result: 'VALID' | 'INVALID';
  evaluatedConstraints: Json[];
  required: boolean;
}

export interface ValidationResult {
  result: 'VALID' | 'INVALID';
  submissionCriteria: Array<{ configuredFailureMessage?: string; result: 'VALID' | 'INVALID' }>;
  parameters: Record<string, ParameterResult>;
}

type InterfaceReference = { objectTypeApiName: string; primaryKeyValue: PrimaryKey };

function actionInterface(interfaces: readonly InterfaceScope[], dataType: WireDataType) {
  const name = dataType.interfaceTypeApiName;
  if (typeof name !== 'string' || !name) throw new Error('missing interface type');
  return requireInterface(interfaces, name);
}

function isInterfaceReference(value: unknown): value is InterfaceReference {
  return record(value) && Object.hasOwn(value, 'objectTypeApiName') && Object.hasOwn(value, 'primaryKeyValue')
    && Object.keys(value).length === 2 && typeof value.objectTypeApiName === 'string'
    && ['string', 'number', 'boolean'].includes(typeof value.primaryKeyValue);
}

// Concrete primary keys need not be unique across implementations. Keep the
// pair for staged handlers and conditions, and only look up visible types.
function interfaceReference(store: ActionReadStore, scope: InterfaceScope, value: unknown): InterfaceReference {
  if (!isInterfaceReference(value) || !scope.mappings.has(value.objectTypeApiName)) {
    throw new Error('expected an implementing object reference');
  }
  const objectTypeApiName = value.objectTypeApiName;
  const primaryKeyValue = store.primaryKey(objectTypeApiName, value.primaryKeyValue);
  if (!store.get(objectTypeApiName, primaryKeyValue)) throw new Error('interface object not found');
  return { objectTypeApiName, primaryKeyValue };
}

/** Turn a wire parameter value into its stored form; throws a message on mismatch. */
function parameterValue(store: ActionReadStore, dataType: WireDataType, value: unknown,
  interfaces: readonly InterfaceScope[], attachmentAllowed?: (rid: string) => boolean): unknown {
  if (dataType.type === 'objectType') {
    if (typeof value !== 'string' || !actionInterface(interfaces, dataType).mappings.has(value)) {
      throw new Error('expected an implementing object type');
    }
    return value;
  }
  if (dataType.type === 'interfaceObject') return interfaceReference(store, actionInterface(interfaces, dataType), value);
  if (value === null || value === undefined) return undefined;
  if (dataType.type === 'scenarioReference') {
    if (!isScenarioRid(value)) {
      throw new Error('expected a Scenario RID');
    }
    return value;
  }
  if (dataType.type === 'attachment') {
    if (!isAttachmentRid(value) || !attachmentAllowed?.(value)) throw new Error('attachment not found');
    return { rid: value };
  }
  if (dataType.type === 'object') {
    const typeName = String(dataType.objectTypeApiName);
    let pk: PrimaryKey | undefined;
    if (typeof value === 'string') {
      const parsed = parseObjectRid(store.model, value);
      if (parsed) {
        if (parsed.type !== typeName) throw new Error(`expected a ${typeName} reference`);
        pk = parsed.pk;
      }
    }
    if (pk === undefined && value && typeof value === 'object') {
      const ref = value as Json;
      const raw = ref.$primaryKey ?? ref.__primaryKey;
      if (raw === undefined) throw new Error(`expected a ${typeName} reference`);
      pk = store.primaryKey(typeName, raw);
    }
    if (pk === undefined) {
      try { pk = store.primaryKey(typeName, value); } catch { throw new Error(`expected a ${typeName} primary key`); }
    }
    if (!store.get(typeName, pk)) throw new Error(`${typeName} object not found`);
    return pk;
  }
  if (dataType.type === 'array') {
    if (!Array.isArray(value)) throw new Error('expected an array');
    if (attachmentCardinality(dataType) === 'multiple' && !value.every(isAttachmentRid)) throw new Error('expected attachment RIDs');
    return value.map((item) => parameterValue(store, dataType.subType as WireDataType, item, interfaces, attachmentAllowed));
  }
  return coerceValue(dataType, value);
}

/**
 * Reads a property of an object passed as an action parameter, as it is
 * stored now. Criteria that compare it (for example `job.state == fromState`)
 * are how an ontology states a transition guard.
 */
export type ObjectPropertyReader = (parameterId: string, propertyTypeId: string) => unknown;

function conditionValue(side: Json, values: Record<string, unknown>, readProperty?: ObjectPropertyReader): unknown {
  if (side?.type === 'parameterId') return values[side.parameterId];
  if (side?.type === 'parameterLength' && side.parameterLength?.type === 'parameterId') {
    const list = values[side.parameterLength.parameterId];
    if (!Array.isArray(list)) throw new Error('expected a list parameter');
    return list.length;
  }
  if (side?.type === 'objectParameterPropertyValue') {
    const ref = side.objectParameterPropertyValue;
    if (!readProperty || typeof ref?.parameterId !== 'string' || typeof ref?.propertyTypeId !== 'string') {
      throw new Error('objectParameterPropertyValue needs an object parameter and a property');
    }
    return readProperty(ref.parameterId, ref.propertyTypeId);
  }
  if (side?.type === 'staticValue') {
    const sv = side.staticValue;
    const inner = sv?.[sv?.type];
    if (sv?.type === 'date' && typeof inner?.dateValue === 'string') return inner.dateValue;
    if (inner && typeof inner === 'object' && sv.type in inner) return inner[sv.type];
    if (sv?.type === 'stringList') return inner?.strings;
    return inner;
  }
  throw new Error(`unsupported condition operand ${side?.type}`);
}

function compare(operator: string, left: unknown, right: unknown): boolean {
  const timestampOrder = left instanceof SqlTimestamp || right instanceof SqlTimestamp
    ? compareSqlTimestamps(left, right) : undefined;
  const aValue = timestampOrder ?? left;
  const bValue = timestampOrder === undefined ? right : 0;
  const equals = () => timestampOrder === undefined
    ? JSON.stringify(left ?? null) === JSON.stringify(right ?? null) : timestampOrder === 0;
  switch (operator) {
    case 'EQUALS': return equals();
    case 'NOT_EQUALS': return !equals();
    case 'GREATER_THAN': return aValue != null && bValue != null && (aValue as number) > (bValue as number);
    case 'GREATER_THAN_OR_EQUALS': return aValue != null && bValue != null && (aValue as number) >= (bValue as number);
    case 'LESS_THAN': return aValue != null && bValue != null && (aValue as number) < (bValue as number);
    case 'LESS_THAN_OR_EQUALS': return aValue != null && bValue != null && (aValue as number) <= (bValue as number);
    case 'INTERSECTS': {
      const a = Array.isArray(left) ? left : [left];
      const b = Array.isArray(right) ? right : [right];
      return a.some(item => b.some(other => item === other || Object.is(item, other)
        || (isInterfaceReference(item) && isInterfaceReference(other)
          && item.objectTypeApiName === other.objectTypeApiName && item.primaryKeyValue === other.primaryKeyValue)
        || ((item instanceof SqlTimestamp || other instanceof SqlTimestamp) && compareSqlTimestamps(item, other) === 0)));
    }
    case 'MATCHES':
      return typeof left === 'string' && typeof right === 'string' && right.length <= 200 && new RegExp(`^(?:${right})$`, 'u').test(left);
    default:
      throw new Error(`unsupported comparison operator ${operator}`);
  }
}

/** Evaluate an ontology IR condition. Unsupported shapes fail closed. */
export function evaluateCondition(condition: IrCondition, values: Record<string, unknown>, readProperty?: ObjectPropertyReader): boolean {
  const body = (condition as Json)[condition.type];
  switch (condition.type) {
    case 'true': return true;
    case 'false': return false;
    case 'and': return (body.conditions as IrCondition[]).every((item) => evaluateCondition(item, values, readProperty));
    case 'or': return (body.conditions as IrCondition[]).some((item) => evaluateCondition(item, values, readProperty));
    case 'not': return !evaluateCondition(body.condition ?? body, values, readProperty);
    case 'comparison': {
      const left = conditionValue(body.left, values, readProperty);
      const right = conditionValue(body.right, values, readProperty);
      return compare(body.operator, left, right);
    }
    default:
      throw new Error(`unsupported condition type ${condition.type}`);
  }
}

const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

export function actionRequest(operation: string, input: unknown): { body: Json; batch: boolean } {
  const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionRequest');
  if (!record(input)) throw invalid();
  if (operation === 'applyAsync' && (!record(input.parameters) || Object.keys(input).some(key => key !== 'parameters'))) {
    throw invalid();
  }
  const batch = operation === 'applyBatch' || operation === 'applyBatchWithOverrides';
  if (operation === 'applyWithOverrides' || operation === 'applyBatchWithOverrides') {
    const allowed = batch ? ['requests', 'options'] : ['request', 'overrides'];
    if (Object.keys(input).some(key => !allowed.includes(key))) throw invalid();
    const options = batch ? input.options : input.request?.options;
    const returns = batch ? ['NONE', 'ALL'] : ['NONE', 'ALL', 'ALL_V2_WITH_DELETIONS'];
    if (options !== undefined && (!record(options)
        || (options.returnEdits !== undefined && !returns.includes(options.returnEdits))
        || (options.mode !== undefined && (batch || !['VALIDATE_ONLY', 'VALIDATE_AND_EXECUTE'].includes(options.mode))))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionOptions');
    }
  }
  if (operation === 'applyWithOverrides') {
    if (!record(input.request) || !record(input.overrides) || !record(input.request.parameters)
        || Object.hasOwn(input.request, 'overrides')) throw invalid();
    return { body: { ...input.request, overrides: input.overrides }, batch };
  }
  if (Object.hasOwn(input, 'overrides')) throw invalid();
  if (batch && Array.isArray(input.requests)) {
    for (const item of input.requests) {
      if (!record(item) || (operation === 'applyBatchWithOverrides'
        ? !record(item.parameters) || Object.hasOwn(item, 'options') : Object.hasOwn(item, 'overrides'))) throw invalid();
    }
  }
  return { body: input, batch };
}

interface GeneratedValues {
  ids: ReadonlyMap<string, string>;
  time?: string;
}

function generatedValues(action: ActionTypeModel, overrides: unknown): GeneratedValues | undefined {
  if (overrides === undefined) return undefined;
  const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidActionOverrides', { actionType: action.apiName });
  if (!record(overrides) || !record(overrides.uniqueIdentifierLinkIdValues)
      || Object.keys(overrides).some(key => key !== 'uniqueIdentifierLinkIdValues' && key !== 'actionExecutionTime')) throw invalid();
  const links = new Set<string>();
  for (const rule of action.rules) {
    if (rule.type === 'applyScenario' || isLinkActionRule(rule) || isInterfaceLinkRule(rule)) continue;
    for (const source of Object.values(rule.propertyValues)) {
      if (source.type === 'uniqueIdentifier') links.add(source.linkId);
    }
  }
  const ids = new Map<string, string>();
  for (const [linkId, value] of Object.entries(overrides.uniqueIdentifierLinkIdValues)) {
    if (!links.has(linkId) || typeof value !== 'string' || !value.length) throw invalid();
    ids.set(linkId, value);
  }
  const time = overrides.actionExecutionTime;
  if (time !== undefined && (typeof time !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(time) || !parseSqlTimestamp(time))) {
    throw invalid();
  }
  return { ids, time };
}

type InterfaceTarget = { properties: Map<string, ValueSource> } & (
  | { type: 'addObject'; objectTypeApiName: string; primaryKey: string }
  | ({ type: 'modifyObject' | 'deleteObject' } & InterfaceReference)
);

// Resolve every target before edits can be staged. Never fall back to a
// concrete property of the same name when a mapping is missing.
function interfaceTargets(store: ActionReadStore, interfaces: readonly InterfaceScope[], rule: InterfaceActionRuleModel,
  dataType: WireDataType, value: unknown): InterfaceTarget[] {
  const create = rule.type === 'addInterface';
  if (actionInterfaceName(dataType) !== rule.interfaceType || create !== (dataType.type === 'objectType')) {
    throw new Error('invalid interface target');
  }
  const scope = requireInterface(interfaces, rule.interfaceType);
  return (Array.isArray(value) ? value : [value]).map(ref => {
    const existing = !create && isInterfaceReference(ref) ? ref : undefined;
    const objectTypeApiName = create && typeof ref === 'string' ? ref : existing?.objectTypeApiName;
    if (!objectTypeApiName) throw new Error('missing interface target');
    const mapping = scope.mappings.get(objectTypeApiName);
    if (!mapping) throw new Error('invalid interface implementation');
    const type = store.type(objectTypeApiName);
    const properties = new Map<string, ValueSource>();
    for (const [key, source] of Object.entries(rule.propertyValues)) {
      const name = interfaceFieldName(key, scope.type);
      const dest = mapping[name];
      if (!Object.hasOwn(mapping, name) || !Object.hasOwn(type.properties, dest) || (!create && dest === type.primaryKey)
          || dest === 'connectorId' || properties.has(dest)) throw new Error('invalid interface property assignment');
      properties.set(dest, source);
    }
    if (create) {
      const key = properties.get(type.primaryKey);
      if (!key || (key.type === 'staticValue' && key.value == null)) throw new Error('missing primary key assignment');
      return { type: 'addObject', objectTypeApiName, primaryKey: type.primaryKey, properties };
    }
    if (!existing) throw new Error('missing interface target');
    return { ...existing, type: rule.type === 'deleteInterface' ? 'deleteObject' : 'modifyObject', properties };
  });
}

export interface ActionArguments {
  links?: ReadonlyMap<InterfaceLinkRule, ResolvedLink[]>;
  targets?: ReadonlyMap<InterfaceActionRuleModel, InterfaceTarget[]>;
  generated?: GeneratedValues;
  values: Record<string, unknown>;
  /** The actual default selected for each omitted argument, including self-copies. */
  omitted: ReadonlyMap<string, ActionDefault | undefined>;
}

export function validateAction(store: ActionReadStore, action: ActionTypeModel, raw: Record<string, unknown>,
  attachmentAllowed?: (rid: string) => boolean, overrides?: unknown,
  interfaces: readonly InterfaceScope[] = []): ActionArguments & { validation: ValidationResult } {
  const generated: GeneratedValues = generatedValues(action, overrides) ?? { ids: new Map() };
  const now = generated.time ??= new Date().toISOString();
  const omitted = new Map<string, ActionDefault | undefined>();
  const parameters: Record<string, ParameterResult> = {};
  const values: Record<string, unknown> = {};
  let valid = true;
  for (const name of Object.keys(raw)) {
    if (!Object.hasOwn(action.parameters, name)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'ActionParameterNotFound', { actionType: action.apiName, parameter: name });
    }
  }
  const readProperty: ObjectPropertyReader = (parameterId, propertyTypeId) => {
    const dataType = action.parameters[parameterId]?.dataType;
    if (dataType?.type === 'interfaceObject') {
      const scope = actionInterface(interfaces, dataType);
      const name = interfaceFieldName(propertyTypeId, scope.type);
      if (!Object.hasOwn(scope.type.properties, name)) throw new Error('unknown interface property');
      const ref = values[parameterId] as InterfaceReference | null | undefined;
      if (!ref) return undefined;
      const mapping = scope.mappings.get(ref.objectTypeApiName);
      if (!mapping || !Object.hasOwn(mapping, name)) return undefined;
      const row = store.get(ref.objectTypeApiName, ref.primaryKeyValue);
      const value = row && Object.hasOwn(row, mapping[name]) ? row[mapping[name]] : undefined;
      return scope.type.properties[name].dataType.type === 'timestamp' ? parseSqlTimestamp(value) ?? value : value;
    }
    if (dataType?.type !== 'object') throw new Error(`${parameterId} is not an object parameter`);
    const typeName = String(dataType.objectTypeApiName);
    const type = store.type(typeName);
    const property = type.properties[propertyTypeId];
    if (!Object.hasOwn(type.properties, propertyTypeId)) throw new Error(`${typeName} has no property ${propertyTypeId}`);
    const pk = values[parameterId] as PrimaryKey | undefined;
    const row = pk == null ? undefined : store.get(typeName, pk);
    const value = row && Object.hasOwn(row, propertyTypeId) ? row[propertyTypeId] : undefined;
    return property.dataType.type === 'timestamp' ? parseSqlTimestamp(value) ?? value : value;
  };
  // Maker conditions refer to earlier form parameters, not sorted model keys.
  const links = new Map<InterfaceLinkRule, ResolvedLink[]>();
  const targets = new Map<InterfaceActionRuleModel, InterfaceTarget[]>();
  const criterionValues: Record<string, unknown> = {};
  const names = new Set([...(action.parameterOrdering ?? []), ...Object.keys(action.parameters)]);
  for (const name of names) {
    if (!Object.hasOwn(action.parameters, name)) continue;
    const param = action.parameters[name];
    let required = param.required;
    let arraySize = param.arraySize;
    let allowedValues = param.allowedValues;
    let labels = param.optionLabels;
    let constraint = param.constraint;
    const constraints: Json[] = [];
    let ok = true;
    try {
      const selected = param.conditionalOverrides?.find(block =>
        evaluateCondition(block.condition, criterionValues, readProperty));
      if (selected?.required !== undefined) {
        required = selected.required;
        arraySize = selected.arraySize;
      }
      if (selected?.allowedValues !== undefined || selected?.constraint !== undefined) {
        allowedValues = selected.allowedValues ?? undefined;
        labels = selected.optionLabels;
        constraint = selected.constraint;
      }
      let value = Object.hasOwn(raw, name) ? raw[name] : undefined;
      if (value === undefined) {
        const source = selected?.defaultValue ?? param.defaultValue;
        omitted.set(name, source);
        if (!source) {
          value = param.dataType.type === 'array' ? [] : null;
        } else if (source.type === 'staticValue') {
          value = source.value;
        } else {
          const type = action.parameters[source.parameterId]?.dataType;
          if (type?.type !== 'object' || parameters[source.parameterId]?.result !== 'VALID') throw new Error('invalid default reference');
          const pk = values[source.parameterId] as PrimaryKey | null;
          const row = pk == null ? undefined : store.get(String(type.objectTypeApiName), pk);
          value = row && Object.hasOwn(row, source.propertyTypeId) ? row[source.propertyTypeId] : null;
        }
      }
      // Check before coercion can normalize impossible calendar dates.
      if (value != null && constraint?.type === 'datetime') {
        const { kind } = constraint;
        const items = Array.isArray(value) ? value : [value];
        if (items.some(item => !validDatetime(kind, item))) throw new Error('invalid ' + kind);
      }
      // Maker encodes an implementation restriction as a oneOf of object types.
      // Reject a disallowed type before resolving any key in that type.
      const interfaceName = actionInterfaceName(param.dataType);
      if (interfaceName && allowedValues && value != null) {
        const refs = Array.isArray(value) ? value : [value];
        const permitted = allowedValues;
        if (refs.some(ref => param.dataType.type === 'objectType'
          ? typeof ref === 'string' && !permitted.includes(ref)
          : isInterfaceReference(ref) && !permitted.includes(ref.objectTypeApiName))) {
          ok = false;
          constraints.push({ type: 'oneOf', options: optionList(allowedValues, labels), otherValuesAllowed: false });
        }
      }
      if (ok) values[name] = value == null ? null : parameterValue(store, param.dataType, value, interfaces, attachmentAllowed);
      if (ok && interfaceName) {
        for (const rule of action.rules) {
          if (isInterfaceActionRule(rule) && rule.objectParameter === name) {
            targets.set(rule, interfaceTargets(store, interfaces, rule, param.dataType, values[name]));
          }
        }
      }
    } catch (error) {
      ok = false;
      constraints.push({ type: 'parameterType', reason: (error as Error).message ?? 'invalid' });
    }
    if (ok && arraySize) {
      const list = values[name];
      const length = Array.isArray(list) ? list.length : 0;
      if (length < (arraySize.gte ?? 0) || length > (arraySize.lte ?? Infinity)) {
        ok = false;
        constraints.push({ type: 'arraySize', ...arraySize });
      }
    }
    if (ok && required && (values[name] == null || (Array.isArray(values[name]) && !(values[name] as unknown[]).length))) {
      ok = false;
      constraints.push({ type: 'required' });
    }
    if (ok && allowedValues && !actionInterfaceName(param.dataType) && values[name] != null) {
      const given = Array.isArray(values[name]) ? values[name] as unknown[] : [values[name]];
      if (!given.every((value) => allowedValues.includes(value as string | number | boolean))) {
        ok = false;
        constraints.push({ type: 'oneOf', options: optionList(allowedValues, labels), otherValuesAllowed: false });
      }
    }
    if (ok && constraint && values[name] != null) {
      constraints.push(...constraintFailures(constraint, values[name], id =>
        parameters[id]?.result === 'VALID' ? values[id] : undefined, now));
      ok = constraints.length === 0;
    }
    if (!ok) valid = false;
    parameters[name] = { result: ok ? 'VALID' : 'INVALID', evaluatedConstraints: constraints, required };
    criterionValues[name] = param.dataType.type === 'timestamp' ? parseSqlTimestamp(values[name]) ?? values[name] : values[name];
  }
  // Resolve the pair after both references have been checked, regardless of
  // argument order. Never choose a relation by name alone.
  for (const rule of action.rules) {
    if (!isInterfaceLinkRule(rule)) continue;
    const { sourceParameter: from, targetParameter: to } = rule;
    if (parameters[from]?.result !== 'VALID' || parameters[to]?.result !== 'VALID') continue;
    try {
      const scope = requireInterface(interfaces, rule.interfaceType);
      links.set(rule, resolveLinks(rule, scope, values[from] as InterfaceReference,
        values[to] as InterfaceReference | InterfaceReference[] | null));
    } catch {
      valid = false;
      parameters[to] = { ...parameters[to], result: 'INVALID',
        evaluatedConstraints: [{ type: 'parameterType', reason: 'invalid interface link endpoints' }] };
    }
  }
  // Creation needs a primary key even when the maker definition left it optional.
  for (const rule of action.rules) {
    if (rule.type === 'applyScenario') {
      const name = rule.scenarioParameter;
      if (parameters[name]?.result === 'VALID' && values[name] == null) {
        valid = false;
        parameters[name] = { result: 'INVALID', evaluatedConstraints: [{ type: 'required' }], required: true };
      }
      continue;
    }
    let source: ValueSource | undefined;
    if (rule.type === 'addObject') {
      source = rule.propertyValues[store.model.objectTypes[rule.objectType].primaryKey];
    } else if (rule.type === 'addInterface') {
      const target = targets.get(rule)?.[0];
      if (target?.type === 'addObject') source = target.properties.get(target.primaryKey);
    }
    if (source?.type === 'parameterId' && values[source.parameterId] == null && parameters[source.parameterId]?.result === 'VALID') {
      valid = false;
      parameters[source.parameterId] = { result: 'INVALID', evaluatedConstraints: [{ type: 'required', reason: 'primary key of the created object' }], required: true };
    }
  }
  const submissionCriteria = action.criteria.map((criterion) => {
    let ok: boolean;
    try {
      ok = valid ? evaluateCondition(criterion.condition, criterionValues, readProperty) : true;
    } catch {
      ok = false; // unsupported condition: fail closed
    }
    if (!ok) valid = false;
    return { ...(criterion.failureMessage ? { configuredFailureMessage: criterion.failureMessage } : {}), result: ok ? 'VALID' as const : 'INVALID' as const };
  });
  return { validation: { result: valid ? 'VALID' : 'INVALID', submissionCriteria, parameters }, values, omitted, generated, ...(links.size ? { links } : {}), ...(targets.size ? { targets } : {}) };
}

export function* actionEdits<ScenarioEdits = Edit>(
  action: ActionTypeModel, { values, omitted, generated, targets, links }: ActionArguments,
  planScenario?: (rule: ApplyScenarioRuleModel, scenarioRid: string) => Iterable<ScenarioEdits>,
  planLink?: (rule: LinkActionRuleModel, values: Record<string, unknown>) => ScenarioEdits,
  planInterfaceLink?: (edge: ResolvedLink) => Iterable<ScenarioEdits>,
): Iterable<Edit | ScenarioEdits> {
  // Scope generated values to one Action item across all of its object rules.
  const ids = new Map(generated?.ids);
  let time = generated?.time;
  const resolve = (source: ValueSource) => {
    switch (source.type) {
      case 'parameterId': return values[source.parameterId];
      case 'staticValue': return source.value;
      case 'currentTime': return time ??= new Date().toISOString();
      case 'uniqueIdentifier':
        if (!ids.has(source.linkId)) ids.set(source.linkId, crypto.randomUUID());
        return ids.get(source.linkId);
    }
  };
  for (const rule of action.rules) {
    if (rule.type === 'applyScenario') {
      const rid = values[rule.scenarioParameter];
      if (!planScenario || typeof rid !== 'string') {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioMerge', { actionType: action.apiName });
      }
      yield* planScenario(rule, rid);
      continue;
    }
    if (isInterfaceLinkRule(rule)) {
      const resolved = links?.get(rule);
      if (!resolved || !planInterfaceLink) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedLinkAction', { actionType: action.apiName });
      }
      for (const edge of resolved) yield* planInterfaceLink(edge);
      continue;
    }
    if (isLinkActionRule(rule)) {
      if (!planLink) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedLinkAction', { actionType: action.apiName });
      yield planLink(rule, values);
      continue;
    }
    if (isInterfaceActionRule(rule)) {
      const resolved = targets?.get(rule);
      if (!resolved) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidInterfaceTarget');
      for (const target of resolved) {
        const objectType = target.objectTypeApiName;
        if (target.type === 'deleteObject') {
          yield { type: 'deleteObject', objectType, primaryKey: target.primaryKeyValue };
          continue;
        }
        const assigned: Row = Object.create(null);
        for (const [key, source] of target.properties) {
          const value = resolve(source);
          if (value !== undefined && (value !== null || target.type === 'modifyObject')) assigned[key] = value;
        }
        if (target.type === 'addObject') yield { type: 'addObject', objectType, row: assigned };
        else yield { type: 'modifyObject', objectType, primaryKey: target.primaryKeyValue, values: assigned };
      }
      continue;
    }
    const assigned: Row = {};
    for (const [prop, source] of Object.entries(rule.propertyValues)) {
      if (rule.type === 'modifyObject' && source.type === 'parameterId') {
        // Every mapped parameter writes its resolved value, including null and [].
        // A configured copy from this same property is an identity operation on
        // the current row, even when an earlier batch item just changed it.
        const fallback = omitted.get(source.parameterId);
        if (fallback?.type === 'objectParameterPropertyValue'
            && fallback.parameterId === rule.objectParameter && fallback.propertyTypeId === prop) continue;
      }
      const value = resolve(source);
      if (value !== undefined && (value !== null || rule.type === 'modifyObject')) assigned[prop] = value;
    }
    if (rule.type === 'addObject') {
      yield { type: 'addObject', objectType: rule.objectType, row: assigned };
      continue;
    }
    const pk = values[rule.objectParameter!] as PrimaryKey;
    if (rule.type === 'deleteObject') {
      yield { type: 'deleteObject', objectType: rule.objectType, primaryKey: pk };
      continue;
    }
    yield { type: 'modifyObject', objectType: rule.objectType, primaryKey: pk, values: assigned };
  }
}

export function planEdits(_store: OntologyStore, action: ActionTypeModel, args: ActionArguments): Edit[] {
  return [...actionEdits(action, args)];
}

export function relationDirections(model: OntologyModel, rid: string) {
  const sides = model.links.filter(link => link.linkTypeId === rid);
  const forward = sides.find(side => side.pairSide === 'A') ?? sides[0];
  const reverse = sides.find(side => side !== forward);
  if (!forward || !reverse) throw new StoreError(404, 'NOT_FOUND', 'LinkTypeNotFound', { linkType: rid });
  return { forward, reverse };
}

export function linkTypeMappings(model: OntologyModel, relationRids: readonly string[]) {
  const links = new Map<string, Set<string>>();
  for (const rid of relationRids) {
    const { forward } = relationDirections(model, rid);
    const names = links.get(forward.sourceType) ?? new Set();
    names.add(forward.apiName);
    links.set(forward.sourceType, names);
  }
  return [...links].map(([objectTypeApiName, names]) => ({ objectTypeApiName, linkTypes: [...names] }));
}

export function operations(action: ActionTypeModel, model: OntologyModel): Json[] {
  // The public LogicRule union has no interface link operation. Its
  // parameterized form belongs in fullLogicRules, not a guessed concrete link.
  return action.rules.filter(rule => !isInterfaceLinkRule(rule)).map(rule => {
    if (rule.type === 'applyScenario') {
      return {
        type: rule.type, scenarioParameter: rule.scenarioParameter, objectTypeApiNames: rule.objectTypes,
        linkTypes: linkTypeMappings(model, rule.linkTypes ?? []),
      };
    }
    if (isLinkActionRule(rule)) {
      const { forward, reverse } = relationDirections(model, rule.relationRid);
      return {
        type: rule.type === 'addLink' ? 'createLink' : 'deleteLink',
        linkTypeApiNameAtoB: forward.apiName, linkTypeApiNameBtoA: reverse.apiName,
        aSideObjectTypeApiName: forward.sourceType, bSideObjectTypeApiName: forward.targetType,
      };
    }
    if (isInterfaceActionRule(rule)) return {
      type: rule.type === 'addInterface' ? 'createInterfaceObject'
        : rule.type === 'deleteInterface' ? 'deleteInterfaceObject' : 'modifyInterfaceObject',
      interfaceTypeApiName: rule.interfaceType,
    };
    return { type: rule.type === 'addObject' ? 'createObject' : rule.type, objectTypeApiName: rule.objectType };
  });
}

export function actionTypeRid(model: Pick<OntologyModel, 'id'>, name: string): string {
  return `ri.actions.yataverse.action-type.${model.id}.${name}`;
}

function actionParameterDataType(dataType: WireDataType): WireDataType {
  if (dataType.type === 'objectType') return { type: 'objectType' };
  if (dataType.type === 'object') {
    const { objectApiName, objectTypeApiName } = dataType;
    return { ...dataType, objectApiName: objectApiName ?? objectTypeApiName,
      objectTypeApiName: objectTypeApiName ?? objectApiName };
  }
  if (dataType.type === 'array' && dataType.subType) {
    return { ...dataType, subType: actionParameterDataType(dataType.subType as WireDataType) };
  }
  return dataType;
}

export function actionTypeV2(model: OntologyModel, action: ActionTypeModel) {
  return {
    apiName: action.apiName,
    displayName: action.displayName,
    ...(action.description ? { description: action.description } : {}),
    status: 'ACTIVE',
    parameters: Object.fromEntries(Object.entries(action.parameters).map(([name, param]) => [name, {
      dataType: actionParameterDataType(param.dataType),
      required: param.required,
      displayName: param.displayName || name,
      typeClasses: (param.typeClasses ?? []).map(({ kind, name }) => ({ kind, name })),
      ...parameterValidation(param),
      ...(param.description ? { description: param.description } : {}),
    }])),
    rid: actionTypeRid(model, action.apiName),
    operations: operations(action, model),
  };
}

export function actionTypeFullMetadata(model: OntologyModel, action: ActionTypeModel) {
  const fullLogicRules = action.rules.map(rule => {
    if (isInterfaceLinkRule(rule)) return {
      type: rule.type === 'addInterfaceLink' ? 'createInterfaceLink' : 'deleteInterfaceLink',
      interfaceTypeApiName: rule.interfaceType, interfaceLinkTypeApiName: rule.interfaceLink,
      sourceObject: rule.sourceParameter, targetObject: rule.targetParameter,
    };
    if (rule.type === 'applyScenario') {
      return { type: rule.type, scenarioParameter: rule.scenarioParameter, objectTypeApiNames: rule.objectTypes,
        linkTypes: linkTypeMappings(model, rule.linkTypes ?? []) };
    }
    if (isLinkActionRule(rule)) {
      return { type: rule.type === 'addLink' ? 'createLink' : 'deleteLink',
        linkTypeApiName: relationDirections(model, rule.relationRid).forward.apiName,
        sourceObject: rule.sourceParameter, targetObject: rule.targetParameter };
    }
    if (isInterfaceActionRule(rule)) {
      if (rule.type === 'deleteInterface') return { type: 'deleteObject', objectToDelete: rule.objectParameter };
      const args = { sharedPropertyArguments: rule.propertyValues, structPropertyArguments: {} };
      return rule.type === 'addInterface'
        ? { type: 'createInterface', interfaceTypeApiName: rule.interfaceType, objectType: rule.objectParameter, ...args }
        : { type: 'modifyInterface', interfaceObjectToModify: rule.objectParameter, ...args };
    }
    if (rule.type === 'deleteObject') return { type: rule.type, objectToDelete: rule.objectParameter };
    const args = { propertyArguments: rule.propertyValues, structPropertyArguments: {} };
    if (rule.type === 'modifyObject') return { type: rule.type, objectToModify: rule.objectParameter, ...args };
    return { type: 'createObject', objectTypeApiName: rule.objectType, ...args };
  });
  return { actionType: actionTypeV2(model, action), fullLogicRules };
}

export function editsResponse(model: OntologyModel, changes: Change[], returnEdits: string | undefined, links: Json[] = []): Json | undefined {
  if (!returnEdits || returnEdits === 'NONE') return undefined;
  const edits = changes.map(change => ({
    type: change.before === undefined ? 'addObject' : change.after === undefined ? 'deleteObject' : 'modifyObject',
    primaryKey: wirePrimaryKey(model, change.objectType, change.primaryKey),
    objectType: change.objectType,
  }));
  const endpoint = (side: Json) => ({ ...side, primaryKey: wirePrimaryKey(model, side.objectType, side.primaryKey) });
  const linkEdits = links.map(link => ({
    ...link, aSideObject: endpoint(link.aSideObject), bSideObject: endpoint(link.bSideObject),
  }));
  return {
    type: 'edits',
    edits: [...edits, ...linkEdits],
    addedObjectCount: edits.filter(edit => edit.type === 'addObject').length,
    modifiedObjectsCount: edits.filter(edit => edit.type === 'modifyObject').length,
    deletedObjectsCount: edits.filter(edit => edit.type === 'deleteObject').length,
    addedLinksCount: links.filter(edit => edit.type === 'addLink').length,
    deletedLinksCount: links.filter(edit => edit.type === 'deleteLink').length,
  };
}
