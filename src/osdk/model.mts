// Compact ontology model derived from @osdk/maker ontology IR.
//
// The loopback OSDK server serves Foundry Ontology API v2 shapes from this
// model. `fromMakerIr` is deterministic, so a model file can be regenerated
// from the same IR and compared byte for byte.

import type { ParameterArraySize } from '@osdk/foundry.ontologies';
import type { InterfaceDeclaration } from './interface-sets.mts';
import { bindMakerLinks } from './maker-links.mts';
import { makerLinkRule, type InterfaceLinkRule } from './interface-link-actions.mts';
import { inheritedMembers, interfaceHierarchy } from './interface-inheritance.mts';
import { checkSharedType, sharedTypeClasses, type SharedCatalog } from './shared-properties.mts';
import { interfaceFieldName } from './interface-field.mts';
import { datetimeConstraint } from './action-datetime.mts';
import { checkActionConstraints, type ActionConstraint } from './action-constraints.mts';
import { validStructFieldNames } from '../ontology-sql-types.mts';
import { vectorDimension, vectorMetric } from '../ontology-vector-types.mts';

export type WireDataType = { type: string; structFieldTypes?: StructFieldModel[]; [key: string]: unknown };

export interface StructFieldModel {
  apiName: string;
  rid: string;
  dataType: WireDataType;
  typeClasses: unknown[];
}

export interface PropertyModel {
  defaultCipherChannelRid?: string;
  dataType: WireDataType;
  displayName?: string;
  description?: string;
}

export interface ObjectTypeModel {
  apiName: string;
  rid?: string;
  displayName: string;
  pluralDisplayName: string;
  description?: string;
  primaryKey: string;
  titleProperty: string;
  status: string;
  visibility: string;
  sharedPropertyTypeMapping?: Record<string, string>;
  properties: Record<string, PropertyModel>;
}

/** Directed traversal: target rows whose `targetKey` equals the source row's `sourceKey`. */
export interface LinkModel {
  apiName: string;
  rid?: string;
  displayName: string;
  linkTypeId: string;
  sourceType: string;
  targetType: string;
  cardinality: 'ONE' | 'MANY';
  sourceKey: string;
  targetKey: string;
  /** Orientation of an independent many-to-many key pair. */
  pairSide?: 'A' | 'B';
  /** Source designation for read-only CAR metadata. Does not authorize pair writes. */
  metadataForward?: boolean;
  /** Property on the many side that stores the foreign key. */
  foreignKeyProperty: string;
}

export type ValueSource =
  | { type: 'uniqueIdentifier'; linkId: string }
  | { type: 'currentTime' }
  | { type: 'parameterId'; parameterId: string }
  | { type: 'staticValue'; value: unknown };

interface ObjectActionRuleModel {
  type: 'addObject' | 'modifyObject' | 'deleteObject';
  objectType: string;
  /** Parameter that names the existing object (modify/delete). */
  objectParameter?: string;
  propertyValues: Record<string, ValueSource>;
}

export interface ApplyScenarioRuleModel {
  type: 'applyScenario';
  scenarioParameter: string;
  objectTypes: string[];
  linkTypes?: string[];
}

export interface LinkActionRuleModel {
  type: 'addLink' | 'deleteLink';
  relationRid: string;
  sourceParameter: string;
  targetParameter: string;
}

export interface InterfaceActionRuleModel {
  type: 'addInterface' | 'modifyInterface' | 'deleteInterface';
  interfaceType: string;
  objectParameter: string;
  propertyValues: Record<string, ValueSource>;
}

export type ModifyInterfaceRuleModel = InterfaceActionRuleModel & { type: 'modifyInterface' };

export function isInterfaceActionRule(rule: ActionRuleModel): rule is InterfaceActionRuleModel {
  return rule.type === 'modifyInterface' || rule.type === 'addInterface' || rule.type === 'deleteInterface';
}

/** Creation selects a type. Existing objects are referenced by typed keys. */
export function actionInterfaceName(type: WireDataType | undefined): string | undefined {
  const element = type?.type === 'array' ? type.subType as WireDataType : type;
  return (element?.type === 'interfaceObject' || type?.type === 'objectType') && typeof element?.interfaceTypeApiName === 'string'
    ? element.interfaceTypeApiName : undefined;
}

export type ActionRuleModel = ObjectActionRuleModel | InterfaceActionRuleModel | ApplyScenarioRuleModel | LinkActionRuleModel | InterfaceLinkRule;

export function isLinkActionRule(rule: ActionRuleModel): rule is LinkActionRuleModel {
  return rule.type === 'addLink' || rule.type === 'deleteLink';
}

export type ActionDefault =
  | { type: 'staticValue'; value: unknown }
  | { type: 'objectParameterPropertyValue'; parameterId: string; propertyTypeId: string };

export interface ParameterOverride {
  arraySize?: ParameterArraySize;
  optionLabels?: string[];
  condition: IrCondition;
  defaultValue?: ActionDefault;
  required?: boolean;
  constraint?: ActionConstraint;
  /** null opens allowed values, replacing any base restriction. */
  allowedValues?: Array<string | number | boolean> | null;
  visibility?: 'editable' | 'disabled' | 'hidden';
}

export interface ActionParameterModel {
  arraySize?: ParameterArraySize;
  typeClasses?: Array<{ kind: string; name: string }>;
  suggestedValues?: Array<string | number | boolean>;
  optionLabels?: string[];
  constraint?: ActionConstraint;
  conditionalOverrides?: ParameterOverride[];
  defaultValue?: ActionDefault;
  dataType: WireDataType;
  required: boolean;
  /** Values from a maker `oneOf` allowedValues list that does not allow other values; enforced by validateAction. */
  allowedValues?: Array<string | number | boolean>;
  displayName?: string;
  description?: string;
}

/** Ontology IR condition, kept verbatim so the server evaluates the definition itself. */
export type IrCondition = { type: string; [key: string]: unknown };

export interface SubmissionCriterionModel {
  condition: IrCondition;
  failureMessage: string;
  /** `ontology` for IR-defined criteria, `overlay` for loopback overlays. */
  origin: 'ontology' | 'overlay';
}

export interface ActionTypeModel {
  apiName: string;
  displayName: string;
  description?: string;
  parameterOrdering: string[];
  parameters: Record<string, ActionParameterModel>;
  rules: ActionRuleModel[];
  execution?: 'staged';
  criteria: SubmissionCriterionModel[];
}

export interface OntologySourceReceipt {
  label: string;
  path: string;
  sha256: string;
  makerVersion: string;
  irSha256: string;
  /** Whether the maker output equals the IR the source folder already carries. */
  matchesFolderIr: boolean | null;
}

export interface ImportedEntityRef {
  apiName: string;
  sourceOntology?: string;
  kind: 'objectType' | 'interfaceType' | 'sharedPropertyType';
  primaryKey?: string;
  properties?: string[];
}

export interface CrossOntologyLinkRef {
  linkTypeId: string;
  apiName: string;
  sourceType: string;
  targetType: string;
  targetOntology?: string;
  direction: 'outbound' | 'inbound';
  cardinality: 'ONE' | 'MANY';
}

export interface ImportedOntologySummary {
  sharedPropertyTypes: Record<string, ImportedEntityRef>;
  interfaceTypes: Record<string, ImportedEntityRef>;
  objectTypes: Record<string, ImportedEntityRef>;
}

export interface CrossOntologyCoverageMetric {
  ontologyId: string;
  importedSptsTotal: number;
  importedInterfacesTotal: number;
  importedObjectTypesTotal: number;
  crossOntologyInterfaceExtendsCount: number;
  crossOntologyInterfaceImplCount: number;
  crossOntologyInheritanceCount: number;
  crossOntologyLinksTotal: number;
  resolvedCrossOntologyLinks: number;
  crossOntologyLinkResolutionRate: number;
}

export interface CrossOntologyCoverageSummary {
  ontologiesTotal: number;
  ontologiesWithImports: number;
  ontologiesWithCrossLinks: number;
  importedSptsTotal: number;
  importedInterfacesTotal: number;
  importedObjectTypesTotal: number;
  crossOntologyInheritanceCount: number;
  crossOntologyLinksTotal: number;
  resolvedCrossOntologyLinks: number;
  crossOntologyLinkResolutionRate: number;
  byOntology: CrossOntologyCoverageMetric[];
}

export interface OntologyModel {
  id: string;
  apiName: string;
  rid: string;
  /** Other apiNames this ontology also answers to (registry "aliases"); same store, not a copy. */
  aliases?: string[];
  displayName: string;
  description: string;
  source?: OntologySourceReceipt;
  /** Resident profile from the registry entry (attached at load time, never compiled into the model file). */
  resident?: ResidentProfile;
  interfaces?: InterfaceDeclaration[];
  sharedPropertyTypes?: SharedCatalog;
  objectTypes: Record<string, ObjectTypeModel>;
  /** Foreign object type schemas compiled via @osdk/maker importOntologyEntity (metadata only; rows live in peer stores). */
  importedObjectTypes?: Record<string, ObjectTypeModel>;
  importedEntities?: ImportedOntologySummary;
  crossOntologyLinks?: CrossOntologyLinkRef[];
  /** Ephemeral type-to-ontology owner map attached only on composite runtime read views. */
  typeOntologyIds?: Record<string, string>;
  links: LinkModel[];
  actionTypes: Record<string, ActionTypeModel>;
}

export function resolveObjectType(
  model: Pick<OntologyModel, 'objectTypes' | 'importedObjectTypes'>,
  name: string,
): ObjectTypeModel | undefined {
  return Object.hasOwn(model.objectTypes, name)
    ? model.objectTypes[name]
    : model.importedObjectTypes && Object.hasOwn(model.importedObjectTypes, name)
      ? model.importedObjectTypes[name]
      : undefined;
}

function inferOntologyPrefix(apiName: string): string | undefined {
  const dot = apiName.lastIndexOf('.');
  return dot > 0 ? apiName.slice(0, dot) : undefined;
}

type Json = Record<string, any>;

function wireType(irType: Json, path: string): WireDataType {
  const kind = String(irType?.type ?? 'string');
  switch (kind) {
    case 'geopoint':
      return { type: 'geohash' };
    case 'vector': {
      const { dimension, supportsSearchWith = [], embeddingModel } = irType.vector ?? {};
      if (!vectorDimension(dimension) || !Array.isArray(supportsSearchWith)
          || supportsSearchWith.some(item => !vectorMetric(item?.value))) {
        throw new Error(`invalid vector declaration in ${path}`);
      }
      return { type: 'vector', dimension, supportsSearchWith,
        ...(embeddingModel === undefined ? {} : { embeddingModel }) };
    }
    case 'array':
      return { type: 'array', subType: wireType(irType.array?.subtype ?? irType.array?.subType ?? { type: 'string' }, path + '.item') };
    case 'struct': {
      const fields: Json[] = irType.struct?.structFields ?? [];
      if (!validStructFieldNames(fields.map(field => field.apiName))) throw new Error(`invalid struct field names in ${path}`);
      return {
        type: 'struct',
        structFieldTypes: fields.map(field => {
          const fieldPath = `${path}.${encodeURIComponent(field.apiName)}`;
          return {
            apiName: field.apiName, rid: `ri.ontology.yataverse.struct-field-type.${fieldPath}`,
            dataType: wireType(field.fieldType, fieldPath), typeClasses: field.typeClasses ?? [],
          };
        }),
      };
    }
    case 'objectTypeReference': {
      const names = irType.objectTypeReference?.interfaceTypeRids;
      if (!Array.isArray(names) || names.length !== 1 || typeof names[0] !== 'string' || !names[0]) {
        throw new Error('expected one interface for object type selection at ' + path);
      }
      return { type: 'objectType', interfaceTypeApiName: names[0] };
    }
    case 'interfaceReference':
    case 'interfaceReferenceList': {
      // Maker writes the interface API name into interfaceTypeRid.
      const interfaceTypeApiName = irType[kind]?.interfaceTypeRid;
      if (typeof interfaceTypeApiName !== 'string' || !interfaceTypeApiName) throw new Error('missing interface type at ' + path);
      const ref = { type: 'interfaceObject', interfaceTypeApiName };
      return kind === 'interfaceReferenceList' ? { type: 'array', subType: ref } : ref;
    }
    case 'objectReference':
      return { type: 'object', objectApiName: irType.objectReference.objectTypeId, objectTypeApiName: irType.objectReference.objectTypeId };
    case 'objectReferenceList':
      return { type: 'array', subType: { type: 'object', objectApiName: irType.objectReferenceList.objectTypeId, objectTypeApiName: irType.objectReferenceList.objectTypeId } };
    case 'stringList': return { type: 'array', subType: { type: 'string' } };
    case 'integerList': return { type: 'array', subType: { type: 'integer' } };
    case 'doubleList': return { type: 'array', subType: { type: 'double' } };
    case 'booleanList': return { type: 'array', subType: { type: 'boolean' } };
    case 'timestampList': return { type: 'array', subType: { type: 'timestamp' } };
    case 'attachmentList': return { type: 'array', subType: { type: 'attachment' } };
    case 'date': return { type: 'date' };
    default: return { type: kind };
  }
}

function staticValue(value: Json): unknown {
  const inner = value?.[value?.type];
  if (value?.type === 'date' && typeof inner?.dateValue === 'string') return inner.dateValue;
  if (inner && typeof inner === 'object' && value.type in inner) return inner[value.type];
  return inner;
}

// Maker encodes list constants in named containers (e.g. stringList.strings).
// Restrict defaults to ordinary values. Resource references require separate authorization.
function actionDefault(prefill: Json, type: WireDataType, path: string): ActionDefault {
  const list = type.type === 'array';
  const kind = list ? (type.subType as WireDataType).type : type.type;
  if (!['string', 'boolean', 'integer', 'double', 'date', 'timestamp'].includes(kind)) {
    throw new Error(`unsupported default type at ${path}`);
  }
  if (prefill?.type === 'objectParameterPropertyValue') {
    const ref = prefill.objectParameterPropertyValue;
    if (typeof ref?.parameterId === 'string' && typeof ref.propertyTypeId === 'string' && ref.structFieldApiName === undefined) {
      return { type: prefill.type, parameterId: ref.parameterId, propertyTypeId: ref.propertyTypeId };
    }
  }
  if (prefill?.type === 'staticValue' && prefill.staticValue?.type === (list ? kind + 'List' : kind)) {
    const inner = staticValue(prefill.staticValue);
    const value = list ? inner?.[kind + 's'] : inner;
    if (value != null && Array.isArray(value) === list) return { type: 'staticValue', value };
  }
  throw new Error(`invalid or unsupported default at ${path}`);
}

function valueSource(value: Json): ValueSource {
  if (value?.type === 'currentTime' && value.currentTime && typeof value.currentTime === 'object' && !Array.isArray(value.currentTime)) {
    return { type: 'currentTime' };
  }
  if (value?.type === 'uniqueIdentifier' && typeof value.uniqueIdentifier?.linkId === 'string' && value.uniqueIdentifier.linkId) {
    return { type: 'uniqueIdentifier', linkId: value.uniqueIdentifier.linkId };
  }
  if (value?.type === 'parameterId') return { type: 'parameterId', parameterId: value.parameterId };
  if (value?.type === 'staticValue') return { type: 'staticValue', value: staticValue(value.staticValue) };
  throw new Error(`unsupported logic rule value ${JSON.stringify(value)}`);
}

function interfaceRule(type: 'addInterface' | 'modifyInterface', body: Json,
  parameters: Record<string, ActionParameterModel>, action: string): InterfaceActionRuleModel {
  const objectParameter = type === 'addInterface' ? body?.objectTypeParameter : body?.interfaceObjectToModifyParameter;
  const target = parameters[objectParameter]?.dataType;
  const interfaceType = actionInterfaceName(target);
  if (!interfaceType || (type === 'addInterface') !== (target?.type === 'objectType')
      || !Object.hasOwn(parameters, objectParameter) || typeof objectParameter !== 'string'
      || (body.interfaceApiName !== undefined && body.interfaceApiName !== interfaceType)) {
    throw new Error(`action ${action}: invalid interface target`);
  }
  // The maker writes shared properties to both the legacy and current maps.
  // Accept a duplicate only when both encode the same assignment.
  const assignments = new Map<string, ValueSource>();
  for (const [wrapped, fields] of [[false, body.sharedPropertyValues], [true, body.interfacePropertyValues]] as const) {
    if (fields === undefined) continue;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('invalid interface property map');
    for (const [name, value] of Object.entries<Json>(fields)) {
      if (wrapped && value?.type !== 'logicRuleValue') throw new Error('unsupported interface property mapping');
      const source = valueSource(wrapped ? value.logicRuleValue : value);
      if (source.type === 'parameterId' && (typeof source.parameterId !== 'string' || !Object.hasOwn(parameters, source.parameterId))) {
        throw new Error(`action ${action}: unknown interface assignment parameter`);
      }
      if (assignments.has(name) && JSON.stringify(assignments.get(name)) !== JSON.stringify(source)) {
        throw new Error(`action ${action}: conflicting interface assignments`);
      }
      assignments.set(name, source);
    }
  }
  if (!assignments.size) throw new Error(`action ${action}: missing interface assignments`);
  return { type, interfaceType, objectParameter, propertyValues: Object.fromEntries(assignments) };
}

function sortRecord<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

type Option = string | number | boolean;

function oneOfSettings(allowed: Json | undefined, type?: WireDataType): {
  allowedValues?: Option[]; suggestedValues?: Option[]; optionLabels?: string[];
} {
  if (allowed?.type !== 'oneOf') return {};
  const body = allowed.oneOf?.oneOf ?? allowed.oneOf;
  const interfaceName = actionInterfaceName(type);
  if (interfaceName && (!Array.isArray(body?.labelledValues) || !body.labelledValues.length)) {
    throw new Error('invalid allowed implementations for ' + interfaceName);
  }
  if (!Array.isArray(body?.labelledValues)) return {};
  const values: Option[] = [];
  const labels: string[] = [];
  for (const item of body.labelledValues) {
    const value = interfaceName ? item?.value?.objectType?.objectTypeId
      : item?.value && typeof item.value === 'object' ? staticValue(item.value) : item?.value;
    if (interfaceName && (item?.value?.type !== 'objectType' || typeof value !== 'string' || !value)) {
      throw new Error('invalid allowed implementation for ' + interfaceName);
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    values.push(value);
    labels.push(typeof item.label === 'string' ? item.label : String(value));
  }
  const open = body.otherValueAllowed?.allowed === true;
  if (!open && !values.length) return {};
  return {
    ...(open ? { suggestedValues: values } : { allowedValues: values }),
    ...(labels.some((label, i) => label !== String(values[i])) ? { optionLabels: labels } : {}),
  };
}

/** Only a closed list restricts submitted values. */
export function oneOfValues(allowed: Json | undefined) {
  return oneOfSettings(allowed).allowedValues;
}

// Maker represents list cardinality as an alternative to a boolean requirement.
function parameterRequirement(config: Json | undefined, type: WireDataType, path: string) {
  if (config?.type !== 'listLengthValidation') return { required: config?.type === 'required' };
  const body = config.listLengthValidation;
  if (type.type !== 'array' || !body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('invalid list requirement at ' + path);
  }
  const { minLength: gte, maxLength: lte } = body;
  if (gte == null && lte == null) return { required: false };
  return { required: gte > 0, arraySize: { ...(gte != null ? { gte } : {}), ...(lte != null ? { lte } : {}) } };
}

// Maker also emits empty text/range bodies for unrestricted parameters.
// In an override they explicitly clear the base allowed-values block.
function actionConstraint(allowed: Json | undefined, type: WireDataType, path: string): ActionConstraint | null | undefined {
  const fail = (): never => { throw new Error('invalid Action constraint at ' + path); };
  if (allowed?.type === 'datetime') return datetimeConstraint(allowed.datetime?.datetime, type, path);
  if (allowed?.type === 'text') {
    const text = allowed.text?.text;
    if (!text || (text.regex !== undefined && typeof text.regex?.regex !== 'string')) return fail();
    if (typeof text !== 'object' || Array.isArray(text)) return fail();
    if (!Object.keys(text).length) return null;
    return {
      type: 'text',
      ...(text.minLength !== undefined ? { minLength: text.minLength } : {}),
      ...(text.maxLength !== undefined ? { maxLength: text.maxLength } : {}),
      ...(text.regex ? { regex: text.regex.regex } : {}),
      ...(text.regex?.failureMessage !== undefined ? { configuredFailureMessage: text.regex.failureMessage } : {}),
    };
  }
  if (allowed?.type === 'range') {
    const range = allowed.range?.range;
    if (!range || typeof range !== 'object' || Array.isArray(range)) return fail();
    if (!Object.keys(range).length) return null;
    const bound = (entry: Json) => {
      const source = entry?.value;
      const inclusive = entry?.inclusive;
      if (source?.type === 'parameterId' && typeof source.parameterId === 'string') {
        return { inclusive, parameterId: source.parameterId };
      }
      if (source?.type === 'parameterLength' && source.parameterLength?.type === 'parameterId') {
        return { inclusive, parameterId: source.parameterLength.parameterId, length: true as const };
      }
      if (source?.type === 'staticValue' && ['integer', 'double'].includes(source.staticValue?.type)) {
        const value = staticValue(source.staticValue);
        if (typeof value === 'number') return { inclusive, value };
      }
      return fail();
    };
    return { type: 'range',
      ...(range.minimum !== undefined ? { minimum: bound(range.minimum) } : {}),
      ...(range.maximum !== undefined ? { maximum: bound(range.maximum) } : {}),
    };
  }
}

/** Validate dependencies at import, including branches short-circuited at runtime. */
function checkOverrideCondition(condition: Json, earlier: ReadonlyMap<string, WireDataType>, path: string): void {
  const body = condition?.[condition?.type];
  switch (condition?.type) {
    case 'true': case 'false': return;
    case 'and': case 'or':
      if (!Array.isArray(body?.conditions) || !body.conditions.length) break;
      for (const part of body.conditions) checkOverrideCondition(part, earlier, path);
      return;
    case 'not':
      checkOverrideCondition(body?.condition ?? body, earlier, path);
      return;
    case 'comparison':
      if (!body?.operator) break;
      for (const side of [body.left, body.right]) {
        if (side?.type === 'staticValue' && staticValue(side.staticValue) !== undefined) continue;
        if (side?.type === 'parameterLength' && side.parameterLength?.type === 'parameterId'
            && earlier.get(side.parameterLength.parameterId)?.type === 'array') continue;
        const id = side?.type === 'parameterId' ? side.parameterId
          : side?.type === 'objectParameterPropertyValue' ? side.objectParameterPropertyValue?.parameterId : undefined;
        if (!earlier.has(id)) throw new Error(`expected earlier parameter in condition at ${path}`);
      }
      return;
  }
  throw new Error(`unsupported override condition at ${path}`);
}

function parameterOverride(entry: Json, type: WireDataType, earlier: ReadonlyMap<string, WireDataType>, path: string): ParameterOverride {
  checkOverrideCondition(entry?.condition, earlier, path);
  const override: ParameterOverride = { condition: entry.condition };
  const seen = new Set<string>();
  if (!Array.isArray(entry.parameterBlockOverrides) || !entry.parameterBlockOverrides.length) {
    throw new Error(`empty parameter override at ${path}`);
  }
  for (const block of entry.parameterBlockOverrides) {
    if (seen.has(block.type)) throw new Error(`duplicate parameter override at ${path}`);
    seen.add(block.type);
    switch (block.type) {
      case 'prefill':
        override.defaultValue = actionDefault(block.prefill?.prefill, type, path);
        break;
      case 'parameterRequired': {
        const config = block.parameterRequired?.required;
        if (!['required', 'notRequired', 'listLengthValidation'].includes(config?.type)) {
          throw new Error(`unsupported required override at ${path}`);
        }
        Object.assign(override, parameterRequirement(config, type, path));
        break;
      }
      case 'allowedValues': {
        const allowed = block.allowedValues?.allowedValues;
        const options = oneOfSettings(allowed, type);
        const constraint = actionConstraint(allowed, type, path);
        if (constraint) override.constraint = constraint;
        else if (constraint === null) override.allowedValues = null;
        else if (options.allowedValues) Object.assign(override, options);
        else if (allowed?.type === 'oneOf' && allowed.oneOf?.oneOf?.otherValueAllowed?.allowed === true) override.allowedValues = null;
        else throw new Error(`unsupported constraint override at ${path}`);
        break;
      }
      case 'visibility': {
        // A form-only block still participates in first-match selection.
        const visibility = block.visibility?.visibility?.type;
        if (!['editable', 'disabled', 'hidden'].includes(visibility)) throw new Error(`invalid visibility at ${path}`);
        override.visibility = visibility;
        break;
      }
      default: throw new Error(`unsupported parameter override at ${path}`);
    }
  }
  return override;
}

// Maker supplies explicit property RIDs. An omitted optional mapping must
// never become a same-named column merely because it exists on the object.
function makerCatalog(input: Json | undefined): SharedCatalog {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid shared property catalog');
  const entries = new Map<string, SharedCatalog[string]>();
  for (const [key, block] of Object.entries<Json>(input)) {
    const def = block?.sharedPropertyType;
    const name = def?.apiName;
    if (typeof name !== 'string' || !name || !def.type || entries.has(name)) throw new Error(`invalid shared property ${key}`);
    entries.set(name, {
      ...(key.startsWith('ri.') && key !== name ? { rid: key } : {}),
      displayName: def.displayMetadata?.displayName ?? name,
      ...(def.displayMetadata?.description ? { description: def.displayMetadata.description } : {}),
      dataType: wireType(def.type, name), typeClasses: sharedTypeClasses(def.typeClasses),
    });
  }
  return sortRecord(Object.fromEntries(entries));
}

function makerInterfaces(
  ontology: Json,
  allObjectTypes: Record<string, ObjectTypeModel>,
  catalog: SharedCatalog,
  links: LinkModel[],
  importedInterfaceTypes: Record<string, Json> = {},
): InterfaceDeclaration[] {
  const descriptions = new Map<string, Record<string, PropertyModel & { requireImplementation: boolean }>>();
  const interfaceEntries: Array<[string, Json, boolean]> = [
    ...Object.entries<Json>(ontology.interfaceTypes ?? {}).map(([id, block]): [string, Json, boolean] => [id, block, false]),
    ...Object.entries<Json>(importedInterfaceTypes)
      .filter(([id]) => !Object.hasOwn(ontology.interfaceTypes ?? {}, id))
      .map(([id, block]): [string, Json, boolean] => [id, block, true]),
  ];
  const declarations = interfaceEntries.flatMap(([id, block, isImported]) => {
    const definition = block?.interfaceType;
    const rawProperties = definition?.propertiesV3 ?? (isImported && definition?.propertiesV2
      ? Object.fromEntries(Object.entries<Json>(definition.propertiesV2).map(([key, v]) => [key, {
        required: v?.required,
        ...(v?.sharedPropertyType ? { sharedPropertyBasedPropertyType: { sharedPropertyType: v.sharedPropertyType, requireImplementation: v?.required === true } } : {}),
      }]))
      : undefined);
    if (!rawProperties) return [];
    const bindings = new Map<string, boolean>();
    const members = Object.fromEntries(Object.entries<Json>(rawProperties).map(([key, field]) => {
      const shared = field.sharedPropertyBasedPropertyType;
      const source = field.interfaceDefinedPropertyType ?? shared?.sharedPropertyType;
      if (!source?.type) throw new Error(`invalid interface field type ${id}.${key}`);
      const dataType = wireType(source.type, id + '.' + key);
      if (shared) {
        if (source.apiName !== key || field.interfaceDefinedPropertyType) throw new Error(`invalid shared property reference ${id}.${key}`);
        checkSharedType(catalog, key, dataType, id);
        bindings.set(key, shared.requireImplementation === true);
      }
      return [key, {
        dataType,
        displayName: source.displayMetadata?.displayName ?? key,
        ...(source.displayMetadata?.description ? { description: source.displayMetadata.description } : {}),
        requireImplementation: (source.constraints?.requireImplementation ?? shared?.requireImplementation) === true,
      }];
    }));
    descriptions.set(id, members);
    return [{
      id, name: definition.displayMetadata?.displayName ?? id,
      ...(bindings.size ? { sharedProperties: Object.fromEntries(bindings) } : {}),
      properties: Object.keys(members), propertyDefinitions: members, explicitProperties: true,
      ...(definition.extendsInterfaces?.length ? { extendsInterfaces: definition.extendsInterfaces } : {}),
    }];
  });
  const hierarchy = interfaceHierarchy(declarations);
  const declaredShared = new Map(declarations.map(item => [item.id, item.sharedProperties]));
  const legacy = new Map<string, Map<string, Record<string, string>>>();
  const byInterface = new Map<string, Map<string, Record<string, string>>>();
  for (const [type, block] of Object.entries<Json>(ontology.objectTypes ?? {})) {
    for (const impl of block.objectType.implementsInterfaces2 ?? []) {
      const id = impl.interfaceTypeApiName;
      const lineage = hierarchy.get(id);
      if (!lineage) continue;
      const mappings = byInterface.get(id) ?? new Map<string, Record<string, string>>();
      if (mappings.has(type)) throw new Error(`duplicate implementation of ${id} on ${type}`);
      const properties = Object.fromEntries([...lineage.fields].map(([key, owner]) =>
        [key, descriptions.get(owner)![key]]));
      const entries = new Map<string, string>();
      for (const [key, mapping] of Object.entries<Json>(impl.propertiesV2 ?? {})) {
        const name = interfaceFieldName(key, { apiName: id, properties });
        const dest = mapping?.propertyTypeRid;
        if (!Object.hasOwn(properties, name) || entries.has(name) || mapping?.type !== 'propertyTypeRid'
            || typeof dest !== 'string' || !Object.hasOwn(allObjectTypes[type].properties, dest)) {
          throw new Error(`invalid interface mapping ${type}.${key}`);
        }
        const actual = allObjectTypes[type].properties[dest].dataType;
        if (JSON.stringify(properties[name].dataType) !== JSON.stringify(actual)) {
          throw new Error(`invalid interface field type ${type}.${key}`);
        }
        entries.set(name, dest);
      }
      // Legacy properties carry a backing shared-property binding. A
      // propertiesV2 local implementation alone does not imply that binding.
      const shared = new Map<string, string>();
      for (const [key, mapping] of Object.entries<Json>(impl.properties ?? {})) {
        const name = interfaceFieldName(key, { apiName: id, properties });
        const owner = lineage.fields.get(name);
        const local = mapping?.propertyTypeRid;
        const object = allObjectTypes[type];
        const existing = object.sharedPropertyTypeMapping?.[name];
        if (!owner || !Object.hasOwn(declaredShared.get(owner) ?? {}, name) || shared.has(name)
            || typeof local !== 'string' || !Object.hasOwn(object.properties, local)
            || (existing !== undefined && existing !== local) || (entries.has(name) && entries.get(name) !== local)) {
          throw new Error(`invalid legacy shared mapping ${type}.${key}`);
        }
        checkSharedType(catalog, name, object.properties[local].dataType, type + '.' + local);
        shared.set(name, local);
        entries.set(name, local);
      }
      if (shared.size) {
        const perType = legacy.get(id) ?? new Map();
        const bindings = Object.fromEntries(shared);
        perType.set(type, bindings);
        legacy.set(id, perType);
        allObjectTypes[type].sharedPropertyTypeMapping = { ...allObjectTypes[type].sharedPropertyTypeMapping, ...bindings };
      }
      for (const [name, property] of Object.entries(properties)) {
        if (property.requireImplementation && !entries.has(name)) throw new Error(`missing required interface mapping ${type}.${name}`);
      }
      mappings.set(type, Object.fromEntries(entries));
      byInterface.set(id, mappings);
    }
  }
  return bindMakerLinks(ontology, declarations.map(item => {
    const mappings = byInterface.get(item.id);
    return {
      ...(legacy.has(item.id) ? { legacyBindings: Object.fromEntries(legacy.get(item.id)!) } : {}),
      ...item, implementingTypes: [...(mappings?.keys() ?? [])].sort(), propertyMapping: Object.fromEntries(mappings ?? []),
    };
  }), allObjectTypes, links, importedInterfaceTypes);
}

function parseObjectTypeBlock(
  apiName: string,
  block: Json,
  catalog: SharedCatalog,
  byRid: Map<string, string>,
  ontologyId: string,
): ObjectTypeModel {
  const type = block?.objectType;
  if (!type) throw new Error(`object type ${apiName} has no objectType block`);
  const properties: Record<string, PropertyModel> = {};
  const bindings = new Map<string, string>();
  for (const [name, prop] of Object.entries<Json>(type.propertyTypes ?? {})) {
    properties[name] = {
      dataType: wireType(prop.type, `${ontologyId}.${apiName}.${name}`),
      ...(prop.displayMetadata?.displayName ? { displayName: prop.displayMetadata.displayName } : {}),
      ...(prop.displayMetadata?.description ? { description: prop.displayMetadata.description } : {}),
    };
    const shared = prop.sharedPropertyTypeApiName ?? byRid.get(prop.sharedPropertyTypeRid);
    if (shared != null || prop.sharedPropertyTypeRid != null) {
      if (typeof shared !== 'string' || bindings.has(shared) || (prop.sharedPropertyTypeRid != null
          && prop.sharedPropertyTypeRid !== shared && byRid.get(prop.sharedPropertyTypeRid) !== shared)) {
        throw new Error(`invalid shared property binding ${apiName}.${name}`);
      }
      checkSharedType(catalog, shared, properties[name].dataType, apiName + '.' + name);
      bindings.set(shared, name);
    }
  }
  const primaryKey = type.primaryKeys?.[0];
  if (!primaryKey || !properties[primaryKey]) throw new Error(`object type ${apiName} has no primary key property`);
  return {
    apiName,
    displayName: type.displayMetadata?.displayName ?? apiName,
    pluralDisplayName: type.displayMetadata?.pluralDisplayName ?? apiName,
    ...(type.displayMetadata?.description ? { description: type.displayMetadata.description } : {}),
    primaryKey,
    titleProperty: type.titlePropertyTypeRid ?? primaryKey,
    status: String(type.status?.type ?? 'experimental').toUpperCase(),
    visibility: type.displayMetadata?.visibility ?? 'NORMAL',
    ...(bindings.size ? { sharedPropertyTypeMapping: Object.fromEntries(bindings) } : {}),
    properties: sortRecord(properties),
  };
}

export function fromMakerIr(ir: Json, meta: { id: string; displayName: string; description: string; source?: OntologySourceReceipt }): OntologyModel {
  const ontology = ir.ontology ?? ir;
  const importedBlock = (ir.importedOntology && typeof ir.importedOntology === 'object'
    ? ir.importedOntology
    : ir.importedTypes && typeof ir.importedTypes === 'object'
      ? ir.importedTypes
      : undefined) as Json | undefined;
  const importedCatalog = makerCatalog(importedBlock?.sharedPropertyTypes);
  const localCatalog = makerCatalog(ontology.sharedPropertyTypes ?? ir.sharedPropertyTypes);
  const catalog = sortRecord({ ...importedCatalog, ...localCatalog });
  const byRid = new Map(Object.entries(catalog).map(([name, def]) => [def.rid ?? name, name]));
  const objectTypes: Record<string, ObjectTypeModel> = {};
  for (const [apiName, block] of Object.entries<Json>(ontology.objectTypes ?? {})) {
    objectTypes[apiName] = parseObjectTypeBlock(apiName, block, catalog, byRid, meta.id);
  }
  const importedObjectTypes: Record<string, ObjectTypeModel> = {};
  for (const [apiName, block] of Object.entries<Json>(importedBlock?.objectTypes ?? {})) {
    if (Object.hasOwn(objectTypes, apiName)) continue;
    importedObjectTypes[apiName] = parseObjectTypeBlock(apiName, block, catalog, byRid, inferOntologyPrefix(apiName) ?? meta.id);
  }
  const allObjectTypes: Record<string, ObjectTypeModel> = { ...importedObjectTypes, ...objectTypes };

  const links: LinkModel[] = [];
  for (const [id, block] of Object.entries<Json>(ontology.linkTypes ?? {})) {
    const def = block.linkType.definition;
    if (def.type === 'manyToMany') {
      const pair = def.manyToMany;
      const side = (key: 'A' | 'B') => {
        const name = pair['objectTypeRid' + key];
        const mapping = pair['objectType' + key + 'PrimaryKeyPropertyMapping'];
        const primary = allObjectTypes[name]?.primaryKey;
        if (!Object.hasOwn(allObjectTypes, name) || !primary || !Array.isArray(mapping) || mapping.length !== 1
          || ![mapping[0]?.from, mapping[0]?.to].every(field => field?.apiName === primary && field.object === name)) {
          throw new Error(`link ${id}: invalid ${key} primary key mapping`);
        }
        return name;
      };
      const a = side('A'), b = side('B');
      const direction = (sourceType: string, targetType: string, metadata: Json, pairSide: 'A' | 'B') => {
        if (typeof metadata?.apiName !== 'string' || !metadata.apiName) throw new Error(`link ${id}: missing side API name`);
        links.push({
          apiName: metadata.apiName, displayName: metadata.displayMetadata?.displayName ?? metadata.apiName,
          linkTypeId: id, sourceType, targetType, cardinality: 'MANY', pairSide,
          sourceKey: allObjectTypes[sourceType].primaryKey, targetKey: allObjectTypes[targetType].primaryKey, foreignKeyProperty: '',
        });
      };
      direction(a, b, pair.objectTypeAToBLinkMetadata, 'A');
      direction(b, a, pair.objectTypeBToALinkMetadata, 'B');
      continue;
    }
    if (def.type !== 'oneToMany') throw new Error(`link ${id}: expected oneToMany or manyToMany, got ${def.type}`);
    const o = def.oneToMany;
    const mapping = o.oneSidePrimaryKeyToManySidePropertyMapping?.[0];
    if (!mapping) throw new Error(`link ${id} has no key mapping`);
    const one = o.objectTypeRidOneSide;
    const many = o.objectTypeRidManySide;
    links.push({
      apiName: o.oneToManyLinkMetadata.apiName,
      displayName: o.oneToManyLinkMetadata.displayMetadata?.displayName ?? o.oneToManyLinkMetadata.apiName,
      linkTypeId: id,
      sourceType: one,
      targetType: many,
      cardinality: 'MANY',
      sourceKey: mapping.from.apiName,
      targetKey: mapping.to.apiName,
      foreignKeyProperty: mapping.to.apiName,
    });
    links.push({
      apiName: o.manyToOneLinkMetadata.apiName,
      displayName: o.manyToOneLinkMetadata.displayMetadata?.displayName ?? o.manyToOneLinkMetadata.apiName,
      linkTypeId: id,
      sourceType: many,
      targetType: one,
      cardinality: 'ONE',
      sourceKey: mapping.to.apiName,
      targetKey: mapping.from.apiName,
      foreignKeyProperty: mapping.to.apiName,
    });
  }
  // Legacy FK definitions can have repeated side names. Reject ambiguity involving an independent pair.
  const sideNames = new Map<string, LinkModel>();
  for (const link of links) {
    const side = JSON.stringify([link.sourceType, link.apiName]);
    if (sideNames.has(side) && (link.pairSide || sideNames.get(side)?.pairSide)) throw new Error(`duplicate link ${link.sourceType}.${link.apiName}`);
    sideNames.set(side, link);
  }
  const pairs = new Map(links.filter(link => link.pairSide === 'A').map(link => [link.linkTypeId, link]));
  links.sort((a, b) => (a.sourceType + '\0' + a.apiName < b.sourceType + '\0' + b.apiName ? -1 : 1));

  const importedInterfaceTypes = (importedBlock?.interfaceTypes ?? {}) as Record<string, Json>;
  const interfaces = makerInterfaces(ontology, allObjectTypes, catalog, links, importedInterfaceTypes);
  const linkCatalog = new Map(inheritedMembers(interfaces).map(item => [item.id, item]));
  const actionTypes: Record<string, ActionTypeModel> = {};
  for (const [apiName, block] of Object.entries<Json>(ontology.actionTypes ?? {})) {
    const at = block.actionType;
    const validations = at.actionTypeLogic?.validation ?? {};
    const parameters: Record<string, ActionParameterModel> = {};
    const declared = at.metadata.parameters ?? {};
    const ids = Object.keys(declared);
    const order: string[] = at.metadata.parameterOrdering ?? ids;
    const earlier = new Map<string, WireDataType>();
    if (!Array.isArray(order) || new Set(order).size !== order.length || order.length !== ids.length
        || order.some(id => typeof id !== 'string' || !Object.hasOwn(declared, id))) {
      throw new Error(`action ${apiName}: invalid parameter ordering`);
    }
    const kind = (t: WireDataType) => t.type === 'array' ? (t.subType as WireDataType).type + 'List' : t.type;
    for (const id of order) {
      const param = declared[id];
      const definition = validations.parameterValidations?.[id];
      const validation = definition?.defaultValidation?.validation;
      const prefill = definition?.defaultValidation?.display?.prefill;
      const path = `${meta.id}.actions.${apiName}.${id}`;
      const dataType = wireType(param.type, path);
      const conditionalOverrides: ParameterOverride[] = (definition?.conditionalOverrides ?? []).map((entry: Json) =>
        parameterOverride(entry, dataType, earlier, path));
      const defaultValue = prefill === undefined ? undefined : actionDefault(prefill, dataType, path);
      for (const ref of [defaultValue, ...conditionalOverrides.map(entry => entry.defaultValue)]) {
        if (ref?.type !== 'objectParameterPropertyValue') continue;
        if (!earlier.has(ref.parameterId)) throw new Error(`expected earlier parameter in default at ${path}`);
        const target = parameters[ref.parameterId].dataType;
        const type = target.type === 'object' ? allObjectTypes[String(target.objectTypeApiName)] : undefined;
        if (!type?.properties || !Object.hasOwn(type.properties, ref.propertyTypeId)
            || kind(type.properties[ref.propertyTypeId].dataType) !== kind(dataType)) {
          throw new Error(`action ${apiName}: invalid default property for ${id}`);
        }
      }
      const typeClasses = param.displayMetadata?.typeClasses;
      if (dataType.type === 'objectType' && validation?.allowedValues?.type === 'objectTypeReference') {
        const allowed = validation.allowedValues.objectTypeReference;
        const names = (allowed?.objectTypeReference ?? allowed)?.interfaceTypeRids;
        if (!Array.isArray(names) || names.length !== 1 || names[0] !== dataType.interfaceTypeApiName) {
          throw new Error('conflicting object type constraint at ' + path);
        }
      }
      const constraint = actionConstraint(validation?.allowedValues, dataType, path);
      parameters[id] = {
        dataType,
        ...(constraint ? { constraint } : {}),
        ...(defaultValue ? { defaultValue } : {}),
        ...(conditionalOverrides.length ? { conditionalOverrides } : {}),
        ...parameterRequirement(validation?.required, dataType, path),
        ...oneOfSettings(validation?.allowedValues, dataType),
        ...(typeClasses?.length ? { typeClasses } : {}),
        ...(param.displayMetadata?.displayName ? { displayName: param.displayMetadata.displayName } : {}),
        ...(param.displayMetadata?.description ? { description: param.displayMetadata.description } : {}),
      };
      checkActionConstraints(parameters[id], earlier, path);
      earlier.set(id, dataType);
    }
    const objectTypeOfParameter = (id: string) => {
      const dataType = parameters[id]?.dataType;
      const name = dataType?.type === 'object' ? dataType.objectTypeApiName : undefined;
      if (typeof name !== 'string') throw new Error(`action ${apiName}: parameter ${id} is not an object reference`);
      return name;
    };
    const rules: ActionRuleModel[] = (at.actionTypeLogic?.logic?.rules ?? []).map((rule: Json) => {
      const body = rule[rule.type];
      if (rule.type === 'modifyInterfaceRule') return interfaceRule('modifyInterface', body, parameters, apiName);
      if (rule.type === 'addInterfaceRule') return interfaceRule('addInterface', body, parameters, apiName);
      if (rule.type === 'addInterfaceLinkRuleV2' || rule.type === 'deleteInterfaceLinkRule') {
        return makerLinkRule(rule.type === 'addInterfaceLinkRuleV2', body, parameters, linkCatalog, apiName);
      }
      if (rule.type === 'addLinkRule' || rule.type === 'deleteLinkRule') {
        const pair = pairs.get(body?.linkTypeId);
        if (!pair || objectTypeOfParameter(body.sourceObject) !== pair.sourceType
          || objectTypeOfParameter(body.targetObject) !== pair.targetType) {
          throw new Error('action ' + apiName + ': invalid link rule');
        }
        return { type: rule.type === 'addLinkRule' ? 'addLink' : 'deleteLink', relationRid: pair.linkTypeId,
          sourceParameter: body.sourceObject, targetParameter: body.targetObject };
      }
      if (rule.type === 'scenarioRule') {
        const scenarioParameter = body?.scenario;
        if (typeof scenarioParameter !== 'string' || parameters[scenarioParameter]?.dataType.type !== 'scenarioReference') {
          throw new Error(`action ${apiName}: scenarioRule must refer to a scenarioReference parameter`);
        }
        const scope = body.scope;
        if (!Array.isArray(scope?.objectTypes) || !Array.isArray(scope.linkTypes) || !(scope.objectTypes.length || scope.linkTypes.length)
            || !scope.objectTypes.every((name: unknown) => typeof name === 'string' && Object.hasOwn(allObjectTypes, name))
            || !scope.linkTypes.every((id: string) => pairs.has(id))) {
          throw new Error(`action ${apiName}: scenarioRule must name supported object types or a valid independent link scope`);
        }
        return { type: 'applyScenario', scenarioParameter, objectTypes: [...new Set<string>(scope.objectTypes)],
          ...(scope.linkTypes.length ? { linkTypes: [...new Set<string>(scope.linkTypes)] } : {}) };
      }
      const propertyValues = Object.fromEntries(Object.entries<Json>(body.propertyValues ?? {}).map(([prop, value]) => [prop, valueSource(value)]));
      switch (rule.type) {
        case 'addObjectRule':
          return { type: 'addObject', objectType: body.objectTypeId, propertyValues };
        case 'modifyObjectRule':
          return { type: 'modifyObject', objectType: objectTypeOfParameter(body.objectToModify), objectParameter: body.objectToModify, propertyValues };
        case 'deleteObjectRule': {
          const objectParameter = body.objectToDelete;
          const target = parameters[objectParameter]?.dataType;
          const interfaceType = actionInterfaceName(target);
          if (interfaceType && target.type !== 'objectType' && typeof objectParameter === 'string' && Object.hasOwn(parameters, objectParameter)) {
            if (Object.keys(propertyValues).length) throw new Error(`action ${apiName}: assignments on interface deletion`);
            return { type: 'deleteInterface', interfaceType, objectParameter, propertyValues: {} };
          }
          return { type: 'deleteObject', objectType: objectTypeOfParameter(objectParameter), objectParameter, propertyValues: {} };
        }
        default:
          throw new Error(`action ${apiName}: unsupported logic rule ${rule.type}`);
      }
    });
    const criteria: SubmissionCriterionModel[] = Object.keys(validations.actionTypeLevelValidation?.rules ?? {})
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => validations.actionTypeLevelValidation.rules[key])
      .filter((rule: Json) => rule.condition?.type !== 'true')
      .map((rule: Json) => ({ condition: rule.condition, failureMessage: rule.displayMetadata?.failureMessage ?? '', origin: 'ontology' as const }));
    actionTypes[apiName] = {
      apiName,
      displayName: at.metadata.displayMetadata?.displayName ?? apiName,
      ...(at.metadata.displayMetadata?.description ? { description: at.metadata.displayMetadata.description } : {}),
      parameterOrdering: order,
      parameters: sortRecord(parameters),
      rules,
      criteria,
    };
  }

  const importedSummary: ImportedOntologySummary = {
    sharedPropertyTypes: sortRecord(Object.fromEntries(Object.keys(importedCatalog).map(apiName => [apiName, {
      apiName, sourceOntology: inferOntologyPrefix(apiName), kind: 'sharedPropertyType' as const,
    }]))),
    interfaceTypes: sortRecord(Object.fromEntries(Object.entries<Json>(importedInterfaceTypes)
      .filter(([id]) => !Object.hasOwn(ontology.interfaceTypes ?? {}, id))
      .map(([apiName, block]) => {
        const props = Object.keys(block?.interfaceType?.propertiesV3 ?? block?.interfaceType?.propertiesV2 ?? {}).sort();
        return [apiName, {
          apiName, sourceOntology: inferOntologyPrefix(apiName), kind: 'interfaceType' as const,
          ...(props.length ? { properties: props } : {}),
        }];
      }))),
    objectTypes: sortRecord(Object.fromEntries(Object.entries(importedObjectTypes).map(([apiName, ot]) => [apiName, {
      apiName, sourceOntology: inferOntologyPrefix(apiName), kind: 'objectType' as const,
      primaryKey: ot.primaryKey, properties: Object.keys(ot.properties).sort(),
    }]))),
  };
  const hasImportedEntities = Boolean(
    Object.keys(importedSummary.sharedPropertyTypes).length
    || Object.keys(importedSummary.interfaceTypes).length
    || Object.keys(importedSummary.objectTypes).length,
  );
  const crossOntologyLinks: CrossOntologyLinkRef[] = links
    .filter(link => !Object.hasOwn(objectTypes, link.sourceType) || !Object.hasOwn(objectTypes, link.targetType))
    .map(link => {
      const outbound = Object.hasOwn(objectTypes, link.sourceType) && !Object.hasOwn(objectTypes, link.targetType);
      const foreignType = outbound ? link.targetType : link.sourceType;
      return {
        linkTypeId: link.linkTypeId,
        apiName: link.apiName,
        sourceType: link.sourceType,
        targetType: link.targetType,
        targetOntology: inferOntologyPrefix(foreignType),
        direction: outbound ? 'outbound' : 'inbound',
        cardinality: link.cardinality,
      };
    });

  return {
    ...(Object.keys(catalog).length ? { sharedPropertyTypes: catalog } : {}),
    ...(interfaces.length ? { interfaces } : {}),
    id: meta.id,
    apiName: meta.id,
    rid: `ri.ontology.yataverse.ontology.${meta.id}`,
    displayName: meta.displayName,
    description: meta.description,
    ...(meta.source ? { source: meta.source } : {}),
    objectTypes: sortRecord(objectTypes),
    ...(Object.keys(importedObjectTypes).length ? { importedObjectTypes: sortRecord(importedObjectTypes) } : {}),
    ...(hasImportedEntities ? { importedEntities: importedSummary } : {}),
    ...(crossOntologyLinks.length ? { crossOntologyLinks } : {}),
    links,
    actionTypes: sortRecord(actionTypes),
  };
}

export function computeCrossOntologyCoverage(models: readonly OntologyModel[]): CrossOntologyCoverageSummary {
  const ownedObjectTypes = new Map<string, string>();
  for (const model of models) {
    for (const apiName of Object.keys(model.objectTypes)) ownedObjectTypes.set(apiName, model.id);
  }
  const byOntology: CrossOntologyCoverageMetric[] = models.map((model) => {
    const imp = model.importedEntities;
    const impIfaceIds = new Set(Object.keys(imp?.interfaceTypes ?? {}));
    const localIfaces = (model.interfaces ?? []).filter(i => !impIfaceIds.has(i.id));
    const crossOntologyInterfaceExtendsCount = localIfaces.filter(i =>
      (i.extendsInterfaces ?? []).some(parent => impIfaceIds.has(parent)),
    ).length;
    const directOrInheritedLocalImpls = new Set<string>();
    for (const iface of model.interfaces ?? []) {
      if (!impIfaceIds.has(iface.id)) continue;
      for (const implType of iface.implementingTypes ?? []) {
        if (Object.hasOwn(model.objectTypes, implType)) directOrInheritedLocalImpls.add(`${implType}::${iface.id}`);
      }
    }
    const outboundLinks = (model.crossOntologyLinks ?? []).filter(l => l.direction === 'outbound');
    const countedLinks = outboundLinks.length
      ? outboundLinks
      : [...new Map((model.crossOntologyLinks ?? []).map(l => [l.linkTypeId, l])).values()];
    const resolvedCrossOntologyLinks = countedLinks.filter(l => {
      const target = l.direction === 'outbound' ? l.targetType : l.sourceType;
      const owner = ownedObjectTypes.get(target);
      return owner !== undefined && owner !== model.id;
    }).length;
    const totalLinks = countedLinks.length;
    return {
      ontologyId: model.id,
      importedSptsTotal: Object.keys(imp?.sharedPropertyTypes ?? {}).length,
      importedInterfacesTotal: impIfaceIds.size,
      importedObjectTypesTotal: Object.keys(imp?.objectTypes ?? {}).length,
      crossOntologyInterfaceExtendsCount,
      crossOntologyInterfaceImplCount: directOrInheritedLocalImpls.size,
      crossOntologyInheritanceCount: crossOntologyInterfaceExtendsCount + directOrInheritedLocalImpls.size,
      crossOntologyLinksTotal: totalLinks,
      resolvedCrossOntologyLinks,
      crossOntologyLinkResolutionRate: totalLinks === 0 ? 1 : Number((resolvedCrossOntologyLinks / totalLinks).toFixed(4)),
    };
  });
  const totalCrossLinks = byOntology.reduce((sum, m) => sum + m.crossOntologyLinksTotal, 0);
  const totalResolvedLinks = byOntology.reduce((sum, m) => sum + m.resolvedCrossOntologyLinks, 0);
  return {
    ontologiesTotal: byOntology.length,
    ontologiesWithImports: byOntology.filter(m => m.importedSptsTotal + m.importedInterfacesTotal + m.importedObjectTypesTotal > 0).length,
    ontologiesWithCrossLinks: byOntology.filter(m => m.crossOntologyLinksTotal > 0).length,
    importedSptsTotal: byOntology.reduce((sum, m) => sum + m.importedSptsTotal, 0),
    importedInterfacesTotal: byOntology.reduce((sum, m) => sum + m.importedInterfacesTotal, 0),
    importedObjectTypesTotal: byOntology.reduce((sum, m) => sum + m.importedObjectTypesTotal, 0),
    crossOntologyInheritanceCount: byOntology.reduce((sum, m) => sum + m.crossOntologyInheritanceCount, 0),
    crossOntologyLinksTotal: totalCrossLinks,
    resolvedCrossOntologyLinks: totalResolvedLinks,
    crossOntologyLinkResolutionRate: totalCrossLinks === 0 ? 1 : Number((totalResolvedLinks / totalCrossLinks).toFixed(4)),
    byOntology,
  };
}

/** Apply a loopback submission-criteria overlay: { [actionApiName]: [{ condition, failureMessage }] }. */
export function withCriteriaOverlay(model: OntologyModel, overlay: Record<string, Array<{ condition: IrCondition; failureMessage?: string }>> | undefined): OntologyModel {
  if (!overlay) return model;
  const actionTypes = { ...model.actionTypes };
  for (const [apiName, rules] of Object.entries(overlay)) {
    const action = actionTypes[apiName];
    if (!action) throw new Error(`criteria overlay names unknown action ${apiName} in ${model.id}`);
    actionTypes[apiName] = {
      ...action,
      criteria: [...action.criteria, ...rules.map((rule) => ({ condition: rule.condition, failureMessage: rule.failureMessage ?? '', origin: 'overlay' as const }))],
    };
  }
  return { ...model, actionTypes };
}

// ---------------------------------------------------------------- resident profile

/** How the resident (shared-bearer) server may run an action. Only side-effect-free dry runs are allowed. */
export const RESIDENT_ACTION_MODES = ['validate-only'] as const;
export type ResidentActionMode = typeof RESIDENT_ACTION_MODES[number];

/**
 * What the resident server on 127.0.0.1:8788 serves of one ontology
 * (Yataverse item 757, AWAI-4003). Its single bearer token has no user or
 * scope, so it may only carry data cleared for sharing and previews without
 * side effects. Object types and actions not listed here are 404 on the
 * resident server; a `validate-only` action refuses every apply except
 * VALIDATE_ONLY, and applyBatch is refused.
 */
export interface ResidentProfile {
  objectTypes: string[];
  actions: Record<string, ResidentActionMode>;
}

/** Parse a registry `resident` block. Throws with `where` in the message. */
export function parseResidentProfile(value: unknown, where: string): ResidentProfile {
  const block = value as Record<string, unknown>;
  if (!block || typeof block !== 'object' || Array.isArray(block)) throw new Error(`${where}: resident must be an object { objectTypes, actions }`);
  const extra = Object.keys(block).filter((key) => key !== 'objectTypes' && key !== 'actions');
  if (extra.length) throw new Error(`${where}: resident has unknown keys ${extra.join(', ')}`);
  const types = block.objectTypes;
  if (!Array.isArray(types) || !types.every((name) => typeof name === 'string' && name)) throw new Error(`${where}: resident.objectTypes must be a list of object type apiNames`);
  if (new Set(types).size !== types.length) throw new Error(`${where}: resident.objectTypes has duplicates`);
  const actions = block.actions;
  if (!actions || typeof actions !== 'object' || Array.isArray(actions)) throw new Error(`${where}: resident.actions must be an object { <action apiName>: "validate-only" }`);
  for (const [name, mode] of Object.entries(actions)) {
    if (!(RESIDENT_ACTION_MODES as readonly unknown[]).includes(mode)) throw new Error(`${where}: resident.actions.${name} must be one of ${RESIDENT_ACTION_MODES.join(', ')}`);
  }
  return { objectTypes: [...types] as string[], actions: { ...(actions as Record<string, ResidentActionMode>) } };
}

/**
 * The part of `model` the resident server serves under `profile`: the listed
 * object types, the links whose two ends are both listed, and the listed
 * actions. Unknown names throw, so a profile cannot silently drift from the
 * model it was written for.
 */
export function projectResident(model: OntologyModel, profile: ResidentProfile): OntologyModel {
  const missingTypes = profile.objectTypes.filter((name) => !model.objectTypes[name]);
  if (missingTypes.length) throw new Error(`${model.id}: resident profile names unknown object types ${missingTypes.join(', ')}`);
  const missingActions = Object.keys(profile.actions).filter((name) => !model.actionTypes[name]);
  if (missingActions.length) throw new Error(`${model.id}: resident profile names unknown actions ${missingActions.join(', ')}`);
  const keep = new Set(profile.objectTypes);
  const visible = new Set(profile.objectTypes.flatMap(name => Object.keys(model.objectTypes[name].sharedPropertyTypeMapping ?? {})));
  const interfaces = model.interfaces?.filter(item => item.implementingTypes?.some(name => keep.has(name)));
  for (const iface of interfaces ?? []) {
    for (const name of Object.keys(iface.sharedProperties ?? {})) visible.add(name);
  }
  return {
    ...model,
    ...(interfaces ? { interfaces } : {}),
    ...(model.sharedPropertyTypes ? { sharedPropertyTypes: Object.fromEntries(
      Object.entries(model.sharedPropertyTypes).filter(([name]) => visible.has(name)),
    ) } : {}),
    resident: profile,
    objectTypes: Object.fromEntries(Object.entries(model.objectTypes).filter(([name]) => keep.has(name))),
    links: model.links.filter((link) => keep.has(link.sourceType) && keep.has(link.targetType)),
    actionTypes: Object.fromEntries(Object.entries(model.actionTypes).filter(([name]) => name in profile.actions)),
  };
}
