// Canonical shared AIP Agents Studio runtime helpers (contexts, objects, variables,
// functions, object queries, PDF document passages, and model/tool execution loop)
// used by both Node OSDK server and Cloudflare Worker.
import { supportsGroup, supportsMetric } from './aggregation-validation.mts';
import { executeQueryFunction, isAsyncQuery, type HostedQueryRegistry, type QueryFunction } from './async-query.mts';
import { isMediaRid } from './media-references.mts';
import type { WireDataType } from './model.mts';
import { vectorScorer } from './nearest-neighbors.mts';
import { supportsObjectSet, supportsWhere } from './object-set-validation.mts';
import { objectTypeRid, propertyTypeRid, wireObject } from './object-wire.mts';
import { aggregate, evaluateObjectSet, findLink, objectRid, order } from './query.mts';
import { StoreError, type PrimaryKey } from './store.mts';
import { prepareTextNeighbors, searchByText, type EmbedTexts, type QueryEmbedding } from './text-nearest-neighbors.mts';

export const AIP_AGENTS_MAX_TEXT = 16 * 1024;

const studioApiNamePattern = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
const studioObjectApiNamePattern = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const studioFunctionRidPattern = /^ri\.function-registry\.[A-Za-z0-9_-]+\.function\.[A-Za-z0-9_-]+$/;
const textEncoder = new TextEncoder();

export type StudioParameter = {
  parameterType:
    | { type: 'string'; defaultValue?: string }
    | { type: 'objectSet'; expectedObjectTypes: string[] };
  access: 'READ_ONLY' | 'READ_WRITE';
  description?: string;
};

export const studioConfigError = () => new StoreError(503, 'UNAVAILABLE', 'AipStudioUnavailable');
export const studioExecutionFailed = () => new StoreError(500, 'INTERNAL', 'SessionExecutionFailed');

const invalidStudioArg = (field: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field });

export function isStudioRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requiredStudioText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

export function studioParameterDefinitions(
  configured: Record<string, StudioParameter> | undefined,
): Record<string, StudioParameter> {
  if (configured === undefined) return {};
  if (!isStudioRecord(configured)) throw studioConfigError();
  return Object.fromEntries(Object.entries(configured).map(([name, parameter]) => {
    if (!studioApiNamePattern.test(name) || (parameter?.access !== 'READ_ONLY' && parameter?.access !== 'READ_WRITE')
        || (parameter.description !== undefined && typeof parameter.description !== 'string')) throw studioConfigError();
    const type = parameter.parameterType;
    let parameterType: StudioParameter['parameterType'];
    if (type?.type === 'string' && (type.defaultValue === undefined
        || (typeof type.defaultValue === 'string' && type.defaultValue.length <= AIP_AGENTS_MAX_TEXT))) {
      parameterType = type.defaultValue === undefined ? { type: type.type } : { type: type.type, defaultValue: type.defaultValue };
    } else if (type?.type === 'objectSet' && Array.isArray(type.expectedObjectTypes) && type.expectedObjectTypes.length
        && type.expectedObjectTypes.length <= 16 && new Set(type.expectedObjectTypes).size === type.expectedObjectTypes.length
        && type.expectedObjectTypes.every(entry => typeof entry === 'string' && studioApiNamePattern.test(entry))) {
      parameterType = { type: type.type, expectedObjectTypes: type.expectedObjectTypes };
    } else throw studioConfigError();
    return [name, {
      parameterType,
      access: parameter.access,
      ...(parameter.description === undefined ? {} : { description: parameter.description }),
    }];
  }));
}

// ============================================================================
// Variables & Tool Trace Types
// ============================================================================

type StringValue = { type: 'string'; value: string };
type SetValue = { type: 'objectSet'; value: string };
export type VariableUpdates = Record<string, StringValue | SetValue>;
export type PlannedVariable =
  | { parameter: string; type: 'string'; value: string }
  | { parameter: string; type: 'objectSet'; objectRids: string[] };
type TraceValue = StringValue | { type: 'rid'; rid: string };
type TraceOutput =
  | { type: 'success'; output: TraceValue }
  | { type: 'failure'; correctionMessage: string };

export type FunctionLocator = { apiName: string; functionRid: string; functionVersion?: string; ontology?: string };
export type ObjectQueryOperation = 'loadObjects' | 'aggregate';

export type ToolTrace = {
  toolMetadata: { type: 'UPDATE_APPLICATION_VARIABLE' | 'FUNCTION' | 'OBJECT_QUERY' | 'REQUEST_CLARIFICATION'; name: string };
  functionSource?: FunctionLocator;
  objectOperation?: ObjectQueryOperation;
  input: { inputs: Record<string, TraceValue> };
  output?: TraceOutput;
};
export type ToolResult = { trace: ToolTrace; content: string; plan?: PlannedVariable; objects?: ObjectReference[] };
export type ToolGroup = { toolCalls: ToolTrace[] };
export type ModelToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type ModelTool = { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } };

// ============================================================================
// Ontology Object Contexts
// ============================================================================

export type ObjectSetInput = { type: 'objectSet'; objectSet: Record<string, unknown>; ontology: string };
export type ObjectSource = {
  objectType: string;
  objectSet?: Record<string, unknown>;
  properties?: string[];
  limit?: number;
  parameter?: string;
  outputParameter?: string;
  semanticSearch?: { property: string; similarityThreshold?: number };
};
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

const maxContextObjects = 32;
const maxContextSources = 8;
const unprintableProperties = new Set(['vector', 'mediaReference', 'attachment', 'timeSeries', 'geotimeSeries', 'cipherText']);
const invalidContextOverride = () => invalidStudioArg('contextsOverride');

export function printableStudioProperty(type: WireDataType): boolean {
  if (unprintableProperties.has(type.type)) return false;
  if (type.type === 'array' && type.subType && typeof type.subType === 'object' && 'type' in type.subType) {
    return printableStudioProperty(type.subType as WireDataType);
  }
  return type.structFieldTypes?.every(field => printableStudioProperty(field.dataType)) ?? true;
}

function validObjectNames(values: unknown, limit: number) {
  return Array.isArray(values) && values.length <= limit && new Set(values).size === values.length
    && values.every(value => typeof value === 'string' && studioObjectApiNamePattern.test(value));
}

function validateObjectSources(config?: ObjectSource[]): ObjectSource[] {
  if (config === undefined) return [];
  if (!Array.isArray(config) || config.length > maxContextSources || config.some(source => !source
      || typeof source.objectType !== 'string' || !studioObjectApiNamePattern.test(source.objectType)
      || (source.parameter !== undefined && (typeof source.parameter !== 'string' || !studioObjectApiNamePattern.test(source.parameter)))
      || (source.objectSet !== undefined && !supportsObjectSet(source.objectSet))
      || (source.properties !== undefined && !validObjectNames(source.properties, 64))
      || (source.outputParameter !== undefined && (typeof source.outputParameter !== 'string' || !studioObjectApiNamePattern.test(source.outputParameter)))
      || (source.semanticSearch !== undefined && (!source.semanticSearch || typeof source.semanticSearch.property !== 'string'
        || !studioObjectApiNamePattern.test(source.semanticSearch.property) || (source.semanticSearch.similarityThreshold !== undefined
          && !Number.isFinite(source.semanticSearch.similarityThreshold))))
      || (source.limit !== undefined && (!Number.isInteger(source.limit) || source.limit < 1 || source.limit > maxContextObjects)))) {
    throw studioConfigError();
  }
  return config;
}

export function validObjectOverride(value: Record<string, unknown>): value is Record<string, unknown> & ObjectOverride {
  const ids = (list: unknown, max: number) => Array.isArray(list) && list.length > 0 && list.length <= max
    && new Set(list).size === list.length && list.every(rid => typeof rid === 'string' && rid.length <= 1024);
  return value.type === 'objectContext' && ids(value.objectRids, maxContextObjects) && ids(value.propertyTypeRids, 64);
}

async function prepareObjectSource(source: ObjectSource, access: ObjectAccess, identity: ContextIdentity,
  input?: ObjectSetInput, semantic?: SemanticQuery) {
  const model = access.context.store.model;
  if (!Object.hasOwn(model.objectTypes, source.objectType)) {
    throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeIdsNotFound', { ...identity, objectTypeIds: [source.objectType] });
  }
  const type = model.objectTypes[source.objectType];
  const properties = source.properties ?? Object.keys(type.properties).filter(name => printableStudioProperty(type.properties[name].dataType));
  if (properties.some(name => !Object.hasOwn(type.properties, name) || !printableStudioProperty(type.properties[name].dataType))) {
    throw studioConfigError();
  }
  const typeRid = objectTypeRid(model, source.objectType);
  const namedProperties = new Map(properties.map(name => [propertyTypeRid(typeRid, name), name]));
  const set = await access.resolve(source.objectSet ?? { type: 'base', objectType: source.objectType });
  if (semantic) await prepareTextNeighbors(set, access.context, access.embed, semantic.signal);
  const result = evaluateObjectSet(set, access.context);
  if (result.scope || Array.from(result.types).some(name => name !== source.objectType)) throw studioConfigError();

  let eligible = result.hits;
  let relevance = result.hasRelevance;
  if (input) {
    const invalidParam = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameter', { ...identity, parameter: source.parameter });
    if (input.ontology !== model.rid && input.ontology !== model.apiName) throw invalidParam();
    const userSet = await access.resolve(input.objectSet);
    if (semantic) await prepareTextNeighbors(userSet, access.context, access.embed, semantic.signal);
    const userResult = evaluateObjectSet(userSet, access.context);
    if (userResult.scope || Array.from(userResult.types).some(name => name !== source.objectType)) throw invalidParam();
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

async function prepareObjectSources(sources: ObjectSource[], open: OpenObjectAccess, identity: ContextIdentity, signal: AbortSignal,
  lookupSet?: LookupObjectSet, semantic?: SemanticQuery) {
  const available = sources.map(source => ({ source, input: lookupSet && lookupSet(source) }))
    .filter(({ source, input }) => !lookupSet || !source.parameter || input);
  if (!available.length) return [];
  signal.throwIfAborted();
  const access = await open();
  const prepared = [];
  for (const { source, input } of available) {
    signal.throwIfAborted();
    prepared.push(await prepareObjectSource(source, access, identity, input, semantic));
  }
  return prepared;
}

export async function studioObjectHistory(config: ObjectSource[] | undefined, open: OpenObjectAccess, identity: ContextIdentity,
  signal: AbortSignal): Promise<(selections: ObjectContext[]) => ObjectContext[]> {
  let prepared;
  try {
    prepared = await prepareObjectSources(validateObjectSources(config), open, identity, signal);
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
  const sources = validateObjectSources(config);
  if (overrides && overrides.length > sources.length) throw invalidContextOverride();
  const objectUpdates: PlannedVariable[] = [];
  if (!(overrides?.length ?? sources.length)) return { objectContexts: [], modelObjects: [], objectUpdates };
  const prepared = await prepareObjectSources(sources, open, identity, signal, lookupSet, overrides ? undefined : { text, signal });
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
  const used = new Set<Awaited<ReturnType<typeof prepareObjectSource>>>();
  const groups = overrides.map(selection => {
    const candidate = prepared.find(source => !used.has(source) && source.matches(selection));
    if (!candidate) throw new StoreError(404, 'NOT_FOUND', 'ObjectContextNotFound', identity);
    used.add(candidate);
    return candidate.project(selection.objectRids, selection.propertyTypeRids);
  });
  return { objectContexts: groups.map(group => group.objectContext), modelObjects: groups.flatMap(group => group.modelObjects), objectUpdates };
}

// ============================================================================
// Context Retrieval & Parameter Inputs
// ============================================================================

export type ContextFunction = { apiName: string; functionRid: string; functionVersion: string; outputParameter?: string };
export type FunctionContext = { functionRid: string; functionVersion: string; retrievedPrompt: string };
export type StudioContexts = { objectContexts: ObjectContext[]; functionRetrievedContexts: FunctionContext[] };
export type StudioContextConfig = {
  contextFunctions?: ContextFunction[];
  objectSources?: ObjectSource[];
  parameters?: Record<string, StudioParameter>;
};
export type StudioInputs = Record<string, { type: 'string'; value: string } | ObjectSetInput>;
type ContextSources = {
  registry?: HostedQueryRegistry;
  allows: (rid: string) => boolean;
  principal: Readonly<{ issuer: string; subject: string; clientId?: string }>;
  openObjects: OpenObjectAccess;
};

const sameContextLocator = (
  a: Pick<ContextFunction, 'functionRid' | 'functionVersion'>,
  b: Pick<ContextFunction, 'functionRid' | 'functionVersion'>,
) => a.functionRid === b.functionRid && a.functionVersion === b.functionVersion;

export function studioParameterInputs(raw: unknown, configured: Record<string, StudioParameter> | undefined,
  identity: ContextIdentity): StudioInputs {
  const invalidParameter = (parameter: string) =>
    new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameter', { ...identity, parameter });
  if (raw !== undefined && !isStudioRecord(raw)) throw invalidParameter('parameterInputs');
  const definitions = studioParameterDefinitions(configured);
  const supplied = new Map(Object.entries(raw ?? {}));
  const values: Array<[string, StudioInputs[string]]> = [];
  for (const key of supplied.keys()) {
    if (!Object.hasOwn(definitions, key)) throw invalidParameter(key);
  }
  for (const [name, definition] of Object.entries(definitions)) {
    const type = definition.parameterType;
    if (!supplied.has(name)) {
      if (type.type === 'string' && type.defaultValue !== undefined) values.push([name, { type: 'string', value: type.defaultValue }]);
      continue;
    }
    const input = supplied.get(name);
    if (!isStudioRecord(input) || (input.type !== 'string' && input.type !== 'objectSet')) throw invalidParameter(name);
    if (input.type !== type.type) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterType', {
        ...identity, parameter: name, expectedType: type.type, receivedType: input.type,
      });
    }
    if (input.type === 'string' && typeof input.value === 'string'
        && input.value.length <= AIP_AGENTS_MAX_TEXT && Object.keys(input).length === 2) {
      values.push([name, { type: 'string', value: input.value }]);
    } else if (input.type === 'objectSet' && isStudioRecord(input.objectSet) && supportsObjectSet(input.objectSet)
        && typeof input.ontology === 'string' && input.ontology.length <= 256 && Object.keys(input).length === 3) {
      values.push([name, { type: 'objectSet', objectSet: input.objectSet, ontology: input.ontology }]);
    } else throw invalidParameter(name);
  }
  return Object.fromEntries(values);
}

function contextLocators(config: ContextFunction[] | undefined): ContextFunction[] {
  if (config === undefined) return [];
  if (!Array.isArray(config) || config.length > 8 || config.some((source, index) => !isStudioRecord(source)
      || typeof source.apiName !== 'string' || !studioApiNamePattern.test(source.apiName)
      || typeof source.functionRid !== 'string' || !studioFunctionRidPattern.test(source.functionRid)
      || typeof source.functionVersion !== 'string' || source.functionVersion.length === 0
      || source.functionVersion.length > 100
      || (source.outputParameter !== undefined && (typeof source.outputParameter !== 'string' || !studioApiNamePattern.test(source.outputParameter)))
      || config.slice(0, index).some(other => sameContextLocator(source, other)))) throw studioConfigError();
  return config;
}

function locateContextFunction(source: ContextFunction, access: ContextSources, identity: ContextIdentity) {
  const missing = () => new StoreError(404, 'NOT_FOUND', 'FunctionLocatorNotFound',
    { ...identity, functionRid: source.functionRid, functionVersion: source.functionVersion });
  if (!access.allows(source.functionRid)) throw missing();
  let selected;
  try {
    selected = access.registry?.get([undefined], source.apiName, undefined, { kind: 'ontologyQuery', version: source.functionVersion });
  } catch (failure) {
    if (failure instanceof StoreError && failure.status === 404) throw missing();
    throw failure;
  }
  if (!selected || selected.rid !== source.functionRid || selected.version !== source.functionVersion
      || isAsyncQuery(selected) || selected.output.type !== 'string') throw missing();
  return selected;
}

export async function studioContexts(config: StudioContextConfig, access: ContextSources, identity: ContextIdentity,
  text: string, parameterInputs: StudioInputs, signal: AbortSignal, override?: unknown) {
  const locators = contextLocators(config.contextFunctions);
  const objectOverride: ObjectOverride[] = [];
  const functionOverride: Record<string, unknown>[] = [];
  if (override !== undefined) {
    if (!Array.isArray(override) || override.length > 16) throw invalidContextOverride();
    for (const item of override) {
      if (!isStudioRecord(item)) throw invalidContextOverride();
      if (item.type === 'functionRetrievedContext') functionOverride.push(item);
      else if (validObjectOverride(item)) objectOverride.push(item);
      else throw invalidContextOverride();
    }
  }
  const definitions = studioParameterDefinitions(config.parameters);
  const outputParameter = (name: string, type: 'string' | 'objectSet') => {
    const definition = Object.hasOwn(definitions, name) ? definitions[name] : undefined;
    if (definition?.access !== 'READ_WRITE' || definition.parameterType.type !== type) throw studioConfigError();
    return definition.parameterType;
  };
  for (const source of locators) {
    if (source.outputParameter !== undefined) outputParameter(source.outputParameter, 'string');
  }
  const lookupSet = (source: ObjectSource) => {
    if (source.outputParameter !== undefined) {
      const output = outputParameter(source.outputParameter, 'objectSet');
      if (output.type !== 'objectSet' || !output.expectedObjectTypes.includes(source.objectType)) throw studioConfigError();
    }
    if (source.parameter === undefined) return undefined;
    const definition = Object.hasOwn(definitions, source.parameter) ? definitions[source.parameter].parameterType : undefined;
    if (definition?.type !== 'objectSet' || !definition.expectedObjectTypes.includes(source.objectType)) throw studioConfigError();
    const input = Object.hasOwn(parameterInputs, source.parameter) ? parameterInputs[source.parameter] : undefined;
    return input?.type === 'objectSet' ? input : undefined;
  };
  const { objectContexts, modelObjects, objectUpdates } = await studioObjectContexts(config.objectSources, access.openObjects,
    identity, signal, lookupSet, text, override === undefined ? undefined : objectOverride);

  const planned: PlannedVariable[] = objectUpdates;
  let functionRetrievedContexts: FunctionContext[];
  if (override !== undefined) {
    if (functionOverride.length > locators.length) throw invalidContextOverride();
    const seen = new Set<ContextFunction>();
    functionRetrievedContexts = functionOverride.map(item => {
      const source = item?.type === 'functionRetrievedContext'
        && typeof item.functionRid === 'string' && typeof item.functionVersion === 'string'
        ? locators.find(candidate => candidate.functionRid === item.functionRid && candidate.functionVersion === item.functionVersion) : undefined;
      if (!source || seen.has(source) || typeof item.retrievedPrompt !== 'string') throw invalidContextOverride();
      locateContextFunction(source, access, identity);
      seen.add(source);
      return { functionRid: source.functionRid, functionVersion: source.functionVersion, retrievedPrompt: item.retrievedPrompt };
    });
  } else {
    const queries = locators.map(source => ({ source, definition: locateContextFunction(source, access, identity) }));
    functionRetrievedContexts = [];
    for (const { source, definition } of queries) {
      signal.throwIfAborted();
      const { value } = await executeQueryFunction(definition,
        { userInput: text, parameterInputs, caller: access.principal }, signal);
      signal.throwIfAborted();
      if (value === null) continue;
      if (typeof value !== 'string') throw new StoreError(502, 'INTERNAL', 'RagContextUnavailable');
      if (value.length > AIP_AGENTS_MAX_TEXT) throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
      if (source.outputParameter !== undefined) planned.push({ parameter: source.outputParameter, type: 'string', value });
      if (value === '') continue;
      functionRetrievedContexts.push({
        functionRid: source.functionRid, functionVersion: source.functionVersion, retrievedPrompt: value,
      });
    }
  }
  if (functionRetrievedContexts.some(context => context.retrievedPrompt.length > AIP_AGENTS_MAX_TEXT)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
  }
  const contexts: StudioContexts = { objectContexts, functionRetrievedContexts };
  return { contexts, modelObjects, planned };
}

// ============================================================================
// Application Variable Updates Tool
// ============================================================================

const maxUpdateVariables = 16;
const maxVariableObjects = 128;

export function studioVariables(configured: Record<string, StudioParameter> | undefined, allowed: string[] | undefined,
  deterministic: PlannedVariable[], modelObjects: ObjectReference[]) {
  const definitions = studioParameterDefinitions(configured);
  const requested = allowed ?? [];
  if (!Array.isArray(requested) || requested.length > maxUpdateVariables || new Set(requested).size !== requested.length
      || requested.some(parameter => typeof parameter !== 'string' || !Object.hasOwn(definitions, parameter)
        || definitions[parameter].access !== 'READ_WRITE')) throw studioConfigError();
  const objects = new Map(modelObjects.map(object => [object.objectRid, object.objectType]));
  const byTool = new Map<string, string>();
  const updates = new Map<string, PlannedVariable>(deterministic.map(item => [item.parameter, item]));
  const accepted: Array<{ trace: ToolTrace; plan: PlannedVariable }> = [];
  const tools: ModelTool[] = requested.map((parameter, index) => {
    const definition = definitions[parameter];
    const type = definition.parameterType;
    const name = 'update_application_variable_' + index;
    byTool.set(name, parameter);
    const schema = type.type === 'string' ? { type: 'string', maxLength: AIP_AGENTS_MAX_TEXT }
      : { type: 'array', items: { type: 'string' }, maxItems: maxVariableObjects };
    const valueHint = type.type === 'string' ? 'Supply the new string value.'
      : 'Supply an array of object RIDs selected from the supplied Ontology context. An empty array clears the set.';
    return { type: 'function', function: {
      name, description: ['Update the application variable ' + parameter + '.', definition.description, valueHint].filter(Boolean).join(' '),
      parameters: { type: 'object', properties: { value: schema }, required: ['value'], additionalProperties: false },
    } };
  });
  function apply(call: ModelToolCall): ToolResult {
    const parameter = byTool.get(call.function.name);
    const trace: ToolTrace = {
      toolMetadata: {
        name: parameter ? 'Update application variable: ' + parameter : 'Update application variable',
        type: 'UPDATE_APPLICATION_VARIABLE',
      },
      input: { inputs: parameter ? { parameter: { type: 'string', value: parameter } } : {} },
    };
    let plan: PlannedVariable | undefined;
    let message = 'This variable is unavailable for updates.';
    if (parameter) {
      const type = definitions[parameter].parameterType;
      let args: unknown;
      try { args = JSON.parse(call.function.arguments); } catch { /* invalid tool input */ }
      const value = isStudioRecord(args) && Object.keys(args).length === 1 ? args.value : undefined;
      if (type.type === 'string' && typeof value === 'string' && value.length <= AIP_AGENTS_MAX_TEXT) {
        plan = { parameter, type: 'string', value };
        trace.input.inputs.value = { type: 'string', value };
      } else if (type.type === 'objectSet' && Array.isArray(value) && value.length <= maxVariableObjects
          && new Set(value).size === value.length && value.every(rid => typeof rid === 'string'
            && type.expectedObjectTypes.includes(objects.get(rid) ?? ''))) {
        plan = { parameter, type: 'objectSet', objectRids: value };
      } else message = 'Supply a valid value from the authorized application context.';
    }
    if (plan) return { trace, content: 'Application variable update accepted.', plan };
    trace.output = { type: 'failure', correctionMessage: message };
    return { trace, content: message };
  }

  function record({ plan, trace, objects: retrieved }: ToolResult) {
    for (const object of retrieved ?? []) objects.set(object.objectRid, object.objectType);
    if (!plan) return;
    updates.set(plan.parameter, plan);
    if (plan.type === 'string') trace.output = { type: 'success', output: { type: 'string', value: plan.value } };
    else accepted.push({ trace, plan });
  }
  async function finalize(saveObjects: (rids: string[]) => Promise<string>, signal: AbortSignal) {
    const minted = new Map<string, string>();
    async function materialize(plan: PlannedVariable): Promise<StringValue | SetValue> {
      signal.throwIfAborted();
      if (plan.type === 'string') return { type: 'string', value: plan.value };
      const key = JSON.stringify(plan.objectRids);
      let value = minted.get(key);
      if (!value) {
        value = await saveObjects(plan.objectRids);
        minted.set(key, value);
      }
      return { type: 'objectSet', value };
    }
    const parameterUpdates: VariableUpdates = Object.create(null);
    for (const [parameter, plan] of updates) parameterUpdates[parameter] = await materialize(plan);
    for (const { trace, plan } of accepted) {
      const value = await materialize(plan);
      trace.output = { type: 'success', output: value.type === 'string' ? value : { type: 'rid', rid: value.value } };
    }
    return parameterUpdates;
  }
  return { tools, apply, record, finalize };
}

// ============================================================================
// Function Tools
// ============================================================================

export type FunctionTool = FunctionLocator & { description?: string; parametersFromVariables?: Record<string, string> };
export type OpenFunctionTool = (source: FunctionLocator) => QueryFunction | undefined;
type FunctionInputSpec = { schema: Record<string, unknown>; accepts: (value: unknown) => boolean };

const maxFunctionPayload = 8 * 1024;
const stringFunctionInput: FunctionInputSpec = {
  schema: { type: 'string', maxLength: maxFunctionPayload },
  accepts: value => typeof value === 'string' && value.length <= maxFunctionPayload,
};
const booleanFunctionInput: FunctionInputSpec = {
  schema: { type: 'boolean' },
  accepts: value => typeof value === 'boolean',
};
const numberFunctionInput: FunctionInputSpec = {
  schema: { type: 'number' },
  accepts: value => typeof value === 'number' && Number.isFinite(value),
};
const integerFunctionInput: FunctionInputSpec = {
  schema: { type: 'integer' },
  accepts: Number.isSafeInteger,
};
const scalarFunctionInputs: Readonly<Record<string, FunctionInputSpec>> = {
  string: stringFunctionInput, rid: stringFunctionInput, date: stringFunctionInput, timestamp: stringFunctionInput,
  boolean: booleanFunctionInput, float: numberFunctionInput, double: numberFunctionInput,
  byte: integerFunctionInput, short: integerFunctionInput, integer: integerFunctionInput, long: integerFunctionInput,
};

function functionParameterType(data: unknown, depth = 0): FunctionInputSpec | undefined {
  if (!isStudioRecord(data) || typeof data.type !== 'string' || depth > 4) return;
  if (Object.hasOwn(scalarFunctionInputs, data.type)) return scalarFunctionInputs[data.type];
  const item = data.type === 'array' || data.type === 'set' ? functionParameterType(data.subType, depth + 1) : undefined;
  if (item) return {
    schema: { type: 'array', items: item.schema, maxItems: 128, ...(data.type === 'set' ? { uniqueItems: true } : {}) },
    accepts: value => Array.isArray(value) && value.length <= 128 && value.every(item.accepts)
      && (data.type !== 'set' || new Set(value.map(element => JSON.stringify(element))).size === value.length),
  };
}

export function resolveStudioFunction(registry: HostedQueryRegistry | undefined, source: FunctionLocator,
  ontology: readonly (string | undefined)[]) {
  const selection = source.functionVersion === undefined ? undefined
    : { kind: 'ontologyQuery' as const, version: source.functionVersion };
  const query = registry?.get(ontology, source.apiName, undefined, selection);
  return query?.rid === source.functionRid && !isAsyncQuery(query) ? query : undefined;
}

function validateFunctionToolConfig(source: FunctionTool) {
  if (!isStudioRecord(source) || typeof source.apiName !== 'string' || !studioApiNamePattern.test(source.apiName)
      || typeof source.functionRid !== 'string' || !studioFunctionRidPattern.test(source.functionRid)
      || (source.functionVersion !== undefined && (typeof source.functionVersion !== 'string'
        || !source.functionVersion || source.functionVersion.length > 100))
      || (source.ontology !== undefined && (typeof source.ontology !== 'string'
        || !/^[a-zA-Z0-9_.-]{1,256}$/.test(source.ontology)))
      || (source.description !== undefined && (typeof source.description !== 'string' || source.description.length > 2048))
      || (source.parametersFromVariables !== undefined && (!isStudioRecord(source.parametersFromVariables)
        || Object.entries(source.parametersFromVariables).some(([parameter, variable]) => !studioApiNamePattern.test(parameter)
          || typeof variable !== 'string' || !studioApiNamePattern.test(variable))))) throw studioConfigError();
  return source;
}

function formatTraceValue(value: unknown): { type: 'string'; value: string } {
  return { type: 'string', value: typeof value === 'string' ? value : JSON.stringify(value) };
}

export function studioFunctionTools(raw: FunctionTool[] | undefined, parameterInputs: StudioInputs, open: OpenFunctionTool) {
  if (raw !== undefined && (!Array.isArray(raw) || raw.length > 8)) throw studioConfigError();
  const commands = new Map<string, {
    source: FunctionLocator;
    query: QueryFunction;
    supplied: Record<string, FunctionInputSpec>;
    bound: Record<string, unknown>;
  }>();
  const tools: ModelTool[] = [];
  for (const [index, item] of (raw ?? []).entries()) {
    const settings = validateFunctionToolConfig(item);
    const { apiName, functionRid, functionVersion, ontology } = settings;
    const source = { apiName, functionRid, functionVersion, ontology };
    const query = open(source);
    if (!query) continue;
    const bound: Record<string, unknown> = Object.create(null);
    const supplied: Record<string, FunctionInputSpec> = Object.create(null);
    const bindings = new Map(Object.entries(settings.parametersFromVariables ?? {}));
    const required: string[] = [];
    for (const [name, parameter] of Object.entries(query.parameters)) {
      const input = functionParameterType(parameter.dataType);
      if (!input) throw studioConfigError();
      const variable = bindings.get(name);
      if (variable !== undefined) {
        const value = Object.hasOwn(parameterInputs, variable) ? parameterInputs[variable] : undefined;
        if (value?.type !== 'string' || !input.accepts(value.value)) throw studioConfigError();
        bound[name] = value.value;
        bindings.delete(name);
      } else {
        supplied[name] = input;
        if (parameter.required) required.push(name);
      }
    }
    if (bindings.size) throw studioConfigError();
    const name = 'call_function_' + index;
    commands.set(name, { source: { ...source, functionVersion: query.version }, query, supplied, bound });
    tools.push({
      type: 'function',
      function: {
        name,
        description: settings.description ?? query.description ?? query.displayName ?? apiName,
        parameters: {
          type: 'object',
          properties: Object.fromEntries(Object.entries(supplied).map(([key, input]) => {
            const description = query.parameters[key].description;
            return [key, { ...input.schema, ...(description ? { description } : {}) }];
          })),
          required,
          additionalProperties: false,
        },
      },
    });
  }

  async function call(modelCall: ModelToolCall, signal: AbortSignal) {
    const command = commands.get(modelCall.function.name);
    if (!command) return;
    const { query, supplied, bound, source } = command;
    const trace: ToolTrace = {
      functionSource: source,
      toolMetadata: { type: 'FUNCTION', name: query.displayName ?? query.apiName },
      input: { inputs: {} },
    };
    const failure = (message: string) => {
      trace.output = { type: 'failure', correctionMessage: message };
      return { trace, content: message };
    };
    const rawArguments = modelCall.function.arguments;
    if (textEncoder.encode(rawArguments).length > maxFunctionPayload) return failure('Function arguments are too large.');
    let args: unknown;
    try { args = JSON.parse(rawArguments); } catch { return failure('Provide valid JSON function arguments.'); }
    if (!isStudioRecord(args) || Object.entries(args).some(([key, value]) => !supplied[key]?.accepts(value))
        || Object.keys(supplied).some(key => query.parameters[key].required && !Object.hasOwn(args, key))) {
      return failure('Provide the configured function arguments with the declared types.');
    }
    const parameters = { ...args, ...bound };
    if (textEncoder.encode(JSON.stringify(parameters)).length > maxFunctionPayload) return failure('Function arguments are too large.');
    trace.input.inputs = Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key, formatTraceValue(value)]));
    signal.throwIfAborted();
    try {
      const { value } = await executeQueryFunction(query, parameters, signal);
      signal.throwIfAborted();
      const content = JSON.stringify(value);
      if (content === undefined || textEncoder.encode(content).length > maxFunctionPayload) return failure('Function result is too large.');
      trace.output = { type: 'success', output: formatTraceValue(value) };
      return { trace, content };
    } catch {
      signal.throwIfAborted();
      return failure('The function did not return a result.');
    }
  }
  return { tools, call };
}

// ============================================================================
// Ontology Object Query Tools
// ============================================================================

export type StudioObjectQueryAccess = {
  allows: (operation: ObjectQueryOperation) => boolean;
  open: (operation: ObjectQueryOperation) => Promise<ObjectAccess>;
};
type ObjectQuerySource = { objectType: string; properties: string[]; links?: string[]; limit?: number; outputParameter?: string };
export type ObjectQueryConfig = { sources: ObjectQuerySource[] };

const textTrace = (value: string) => ({ type: 'string' as const, value });
const maxObjectQueryBytes = 16 * 1024;
const invalidObjectQuery = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectQuery');

function validSafeNames(value: unknown, cap: number): value is string[] {
  return Array.isArray(value) && value.length <= cap && new Set(value).size === value.length
    && value.every(name => typeof name === 'string' && studioApiNamePattern.test(name) && !name.startsWith('__')
      && name !== 'constructor' && name !== 'prototype');
}

function configuredObjectQuerySources(raw: ObjectQueryConfig | undefined, parameters: Record<string, StudioParameter> | undefined) {
  const sources = new Map<string, ObjectQuerySource>();
  if (raw === undefined) return sources;
  if (!Array.isArray(raw?.sources) || raw.sources.length > 8) throw studioConfigError();
  const definitions = studioParameterDefinitions(parameters);
  for (const source of raw.sources) {
    if (!source || !validSafeNames([source.objectType], 1) || sources.has(source.objectType)
        || !validSafeNames(source.properties, 32) || (source.links !== undefined && !validSafeNames(source.links, 16))
        || (source.limit !== undefined && (!Number.isInteger(source.limit) || source.limit < 1 || source.limit > 32))) {
      throw studioConfigError();
    }
    if (source.outputParameter !== undefined) {
      const name = source.outputParameter;
      const target = typeof name === 'string' && Object.hasOwn(definitions, name) ? definitions[name] : undefined;
      if (target?.access !== 'READ_WRITE' || target.parameterType.type !== 'objectSet'
          || !target.parameterType.expectedObjectTypes.includes(source.objectType)) throw studioConfigError();
    }
    sources.set(source.objectType, source);
  }
  return sources;
}

function filterPropertiesAllowed(where: unknown, fields: Set<string>): boolean {
  if (!isStudioRecord(where)) return false;
  if (where.type === 'and' || where.type === 'or') {
    return Array.isArray(where.value) && where.value.every(item => filterPropertiesAllowed(item, fields));
  }
  if (where.type === 'not') return filterPropertiesAllowed(where.value, fields);
  return where.propertyIdentifier === undefined && typeof where.field === 'string' && fields.has(where.field);
}

function applyObjectQueryFilter(set: Record<string, unknown>, where: unknown, fields: Set<string>) {
  if (where === undefined) return set;
  if (!supportsWhere(where, 0, 6) || !filterPropertiesAllowed(where, fields)) throw invalidObjectQuery();
  return { type: 'filter', objectSet: set, where };
}

function objectQueryFieldSelection(source: ObjectQuerySource, objectAccess: ObjectAccess) {
  const type = objectAccess.context.store.model.objectTypes[source.objectType];
  if (!type || !source.properties.every(name => Object.hasOwn(type.properties, name)
      && printableStudioProperty(type.properties[name].dataType))) throw studioConfigError();
  return { type, fields: new Set(source.properties) };
}

async function runObjectQuery(initial: ObjectQuerySource, sources: Map<string, ObjectQuerySource>, args: Record<string, unknown>,
  operation: ObjectQueryOperation, open: StudioObjectQueryAccess['open']): Promise<{
  value: unknown; objects?: ToolResult['objects']; plan?: ToolResult['plan'];
}> {
  const hops = args.traverse ?? [];
  if (!Array.isArray(hops) || hops.length > 3 || (args.limit !== undefined && (!Number.isInteger(args.limit)
      || typeof args.limit !== 'number' || args.limit < 1 || args.limit > 32))) throw invalidObjectQuery();
  const opened = await open(operation);
  const model = opened.context.store.model;
  let source = initial;
  let selection = objectQueryFieldSelection(source, opened);
  let set = applyObjectQueryFilter({ type: 'base', objectType: source.objectType }, args.where, selection.fields);
  for (const hop of hops) {
    if (!isStudioRecord(hop) || Object.keys(hop).some(key => key !== 'link' && key !== 'where')
        || typeof hop.link !== 'string' || !source.links?.includes(hop.link)) throw invalidObjectQuery();
    const link = findLink(model, source.objectType, hop.link);
    const target = sources.get(link.targetType);
    if (!target) throw invalidObjectQuery();
    source = target;
    selection = objectQueryFieldSelection(source, opened);
    set = applyObjectQueryFilter({ type: 'searchAround', objectSet: set, link: hop.link }, hop.where, selection.fields);
  }

  const result = evaluateObjectSet(set, opened.context);
  const { fields, type } = selection;
  if (operation === 'aggregate') {
    const metrics = args.aggregation as unknown[];
    const groups = args.groupBy ?? [];
    if (args.select !== undefined || args.limit !== undefined || !Array.isArray(groups) || groups.length > 3
        || metrics.length > 8 || !metrics.every(metric => supportsMetric(metric, false) && isStudioRecord(metric)
          && metric.propertyIdentifier === undefined
          && (metric.type === 'count' || (typeof metric.field === 'string' && fields.has(metric.field))))
        || !groups.every(group => supportsGroup(group) && isStudioRecord(group) && group.propertyIdentifier === undefined
          && typeof group.field === 'string' && fields.has(group.field))) throw invalidObjectQuery();
    return {
      value: aggregate(result, model, { aggregation: metrics, groupBy: groups }),
    };
  }

  const selected = args.select ?? source.properties;
  if (args.groupBy !== undefined || !validSafeNames(selected, 32) || !selected.every(name => fields.has(name))) throw invalidObjectQuery();
  const limit = Math.min(source.limit ?? 10, typeof args.limit === 'number' ? args.limit : 32);
  const hits = order(result.hits, model, undefined).slice(0, limit);
  const objects = hits.map(hit => {
    const rid = objectRid(model, hit.type, hit.row[type.primaryKey] as PrimaryKey);
    const wire = selected.length ? wireObject(model, hit.type, hit.row, selected, true) : {};
    return { objectRid: rid, objectType: hit.type, properties: Object.fromEntries(selected.flatMap(name =>
      Object.hasOwn(wire, name) ? [[name, wire[name]]] : [])) };
  });
  return {
    value: { objects, totalCount: result.hits.length },
    objects,
    ...(source.outputParameter ? {
      plan: {
        type: 'objectSet' as const,
        parameter: source.outputParameter,
        objectRids: objects.map(object => object.objectRid),
      },
    } : {}),
  };
}

export function studioObjectQueryTools(raw: ObjectQueryConfig | undefined, parameters: Record<string, StudioParameter> | undefined,
  access: StudioObjectQueryAccess) {
  const sources = configuredObjectQuerySources(raw, parameters);
  const commands = new Map<string, ObjectQuerySource>();
  const tools: ModelTool[] = [];
  const opened = new Map<ObjectQueryOperation, Promise<ObjectAccess>>();
  const open = (operation: ObjectQueryOperation) => {
    let view = opened.get(operation);
    if (!view) {
      view = access.open(operation);
      opened.set(operation, view);
    }
    return view;
  };
  if (!sources.size) return { tools, call };
  const canLoad = access.allows('loadObjects');
  const canAggregate = access.allows('aggregate');
  if (canLoad || canAggregate) {
    for (const source of sources.values()) {
      const name = 'query_ontology_objects_' + tools.length;
      commands.set(name, source);
      const where = {
        type: 'object',
        description: 'Foundry filter, for example { "type": "eq", "field": "label", "value": "Open" }. Combine filters with and, or, not.',
      };
      tools.push({
        type: 'function',
        function: {
          name,
          description: 'Query ' + source.objectType + '. Allowed properties: ' + source.properties.join(', ')
            + '. Allowed links: ' + (source.links ?? []).join(', ')
            + (canLoad ? '' : '. Include aggregation; only aggregate access is available.'),
          parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
              where,
              traverse: {
                type: 'array',
                maxItems: 3,
                items: {
                  type: 'object',
                  required: ['link'],
                  additionalProperties: false,
                  properties: { link: { type: 'string' }, where },
                },
              },
              ...(canLoad ? {
                select: { type: 'array', maxItems: 32, items: { type: 'string' } },
                limit: { type: 'integer', minimum: 1, maximum: 32 },
              } : {}),
              ...(canAggregate ? {
                aggregation: {
                  type: 'array',
                  minItems: 1,
                  maxItems: 8,
                  items: { type: 'object' },
                  description: 'Foundry metrics such as { "type": "count" } or { "type": "sum", "field": "amount" }.',
                },
                groupBy: {
                  type: 'array',
                  maxItems: 3,
                  items: { type: 'object' },
                  description: 'Foundry grouping such as { "type": "exact", "field": "status", "maxGroupCount": 20 }.',
                },
              } : {}),
            },
          },
        },
      });
    }
  }

  async function call(modelCall: ModelToolCall, signal: AbortSignal): Promise<ToolResult | undefined> {
    const source = commands.get(modelCall.function.name);
    if (!source) return;
    const trace: ToolTrace = {
      objectOperation: 'loadObjects',
      toolMetadata: { type: 'OBJECT_QUERY', name: 'Query ' + source.objectType },
      input: { inputs: {} },
    };
    const failure = (message: string) => {
      trace.output = { type: 'failure', correctionMessage: message };
      return { trace, content: message };
    };
    try {
      const input = modelCall.function.arguments;
      if (textEncoder.encode(input).length > maxObjectQueryBytes) throw invalidObjectQuery();
      const args: unknown = JSON.parse(input);
      if (!isStudioRecord(args) || Object.keys(args).some(key =>
        !['where', 'traverse', 'select', 'limit', 'aggregation', 'groupBy'].includes(key))
          || (args.aggregation !== undefined && (!Array.isArray(args.aggregation) || !args.aggregation.length))) throw invalidObjectQuery();
      const operation = args.aggregation === undefined ? 'loadObjects' : 'aggregate';
      trace.objectOperation = operation;
      trace.input.inputs.operation = textTrace(operation);
      if (!access.allows(operation)) return failure('This Ontology query operation is unavailable.');
      signal.throwIfAborted();
      const { value, objects, plan } = await runObjectQuery(source, sources, args, operation, open);
      signal.throwIfAborted();
      const content = JSON.stringify(value);
      if (textEncoder.encode(content).length > maxObjectQueryBytes) return failure('Narrow the Object Query to fit the tool result limit.');
      trace.output = { type: 'success', output: textTrace('Object Query completed.') };
      return { trace, content, plan, objects };
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof StoreError || error instanceof SyntaxError)) throw error;
      return failure('Supply an available Ontology query with allowed properties, links, and options.');
    }
  }

  return { tools, call };
}

// ============================================================================
// PDF Document Contexts
// ============================================================================

export type DocumentSource = { mediaSetRid: string; mediaItemRid: string };
export type DocumentContext = { documents: DocumentSource[] } & ({
  mode: 'fullText';
} | {
  mode: 'relevantChunks';
  embeddingModel: string;
  limit?: number;
  chunkSize?: number;
  overlap?: number;
});
export type ExtractPdfText = (
  bytes: Uint8Array<ArrayBuffer>,
  options: { range: { start: number }; mode: 'ELECTRONIC'; languages: string[]; maxPages: number; signal: AbortSignal },
  maxBytes: number,
) => Promise<string>;
export type DocumentAccess = {
  readMedia(source: DocumentSource, signal: AbortSignal): Promise<Response>;
  readBody(source: Response, limit: number): Promise<Uint8Array<ArrayBuffer> | null>;
  embed: EmbedTexts;
  extractPdfText?: ExtractPdfText;
};
export type DocumentPassage = { text: string; citation: string };

const maxDocuments = 8;
const maxPdfBytes = 8 * 1024 * 1024;
const maxExtractedBytes = 256 * 1024;
const maxDocumentContextBytes = 128 * 1024;
const maxDocumentChunks = 64;
const maxDocumentChunkSize = 4096;
const documentEmbeddingBatchSize = 16;

const documentTooLarge = () => new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');

function documentSettings(config: DocumentContext) {
  if (!Array.isArray(config?.documents) || config.documents.length < 1 || config.documents.length > maxDocuments
      || config.documents.some(source => !isMediaRid(source?.mediaSetRid, 'set') || !isMediaRid(source?.mediaItemRid, 'item'))
      || new Set(config.documents.map(({ mediaSetRid, mediaItemRid }) => JSON.stringify([mediaSetRid, mediaItemRid]))).size !== config.documents.length) {
    throw studioConfigError();
  }
  if (config.mode === 'fullText') return config;
  if (config.mode !== 'relevantChunks' || typeof config.embeddingModel !== 'string'
      || !config.embeddingModel.trim() || config.embeddingModel.length > 256) throw studioConfigError();
  const chunkSize = config.chunkSize ?? maxDocumentChunkSize;
  const overlap = config.overlap ?? Math.min(512, chunkSize - 1);
  const limit = config.limit ?? 5;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > maxDocumentChunkSize
      || !Number.isInteger(overlap) || overlap < 0 || overlap >= chunkSize
      || !Number.isInteger(limit) || limit < 1 || limit > 16) throw studioConfigError();
  return { ...config, chunkSize, overlap, limit };
}

function makePassage(text: string, source: DocumentSource, page: number): DocumentPassage {
  const citation = '<citation><mediaSetKey>' + source.mediaSetRid + '</mediaSetKey><mediaItemKey>'
    + source.mediaItemRid + '</mediaItemKey><page>' + page + '</page></citation>';
  return { text, citation };
}

async function pagesOfDocument(source: DocumentSource, access: DocumentAccess, signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted();
  const media = await access.readMedia(source, signal);
  if ((media.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/pdf') {
    await media.body?.cancel();
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedDocumentType');
  }
  const bytes = await access.readBody(media, maxPdfBytes);
  if (!bytes) throw documentTooLarge();
  signal.throwIfAborted();
  if (!access.extractPdfText) throw new StoreError(400, 'INVALID_ARGUMENT', 'DocumentTextUnavailable');
  try {
    const result = await access.extractPdfText(bytes, {
      range: { start: 0 }, mode: 'ELECTRONIC', languages: [], maxPages: 128, signal,
    }, maxExtractedBytes);
    return JSON.parse(result);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof RangeError || (error instanceof Error && /exceed|limit/i.test(error.message))) throw documentTooLarge();
    throw new StoreError(400, 'INVALID_ARGUMENT', 'DocumentTextUnavailable');
  }
}

async function rankDocumentPassages(query: string, candidates: DocumentPassage[], model: string, limit: number,
  embed: EmbedTexts, signal: AbortSignal) {
  if (!candidates.length) return [];
  let scorer: ReturnType<typeof vectorScorer> | undefined;
  let dimension: number | undefined;
  const ranked: { index: number; score: number }[] = [];
  for (let index = 0; index < candidates.length; index += documentEmbeddingBatchSize) {
    signal.throwIfAborted();
    const batch = candidates.slice(index, index + documentEmbeddingBatchSize).map(item => item.text);
    const vectors = await embed(model, scorer ? batch : [query, ...batch], dimension, signal);
    if (!scorer) {
      const queryVector = vectors.shift()!;
      dimension = queryVector.length;
      if (queryVector.every(value => value === 0)) {
        throw new StoreError(502, 'UNAVAILABLE', 'InvalidEmbeddingResponse');
      }
      scorer = vectorScorer('COSINE_SIMILARITY', queryVector);
    }
    for (const [offset, vector] of vectors.entries()) {
      const score = scorer(vector);
      if (score !== undefined) ranked.push({ index: index + offset, score });
    }
  }
  return ranked.sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit).map(({ index }) => candidates[index]);
}

export async function studioDocumentPassages(config: DocumentContext | undefined, text: string,
  access: DocumentAccess, signal: AbortSignal): Promise<DocumentPassage[]> {
  if (config === undefined) return [];
  const settings = documentSettings(config);
  const candidates: DocumentPassage[] = [];
  for (const source of settings.documents) {
    for (const [index, page] of (await pagesOfDocument(source, access, signal)).entries()) {
      if (!page.trim()) continue;
      if (settings.mode === 'fullText') {
        candidates.push(makePassage(page, source, index + 1));
      } else {
        const characters = Array.from(page);
        const step = settings.chunkSize - settings.overlap;
        for (let offset = 0; offset < characters.length; offset += step) {
          const end = Math.min(characters.length, offset + settings.chunkSize);
          const part = characters.slice(offset, end).join('').trim();
          if (part) candidates.push(makePassage(part, source, index + 1));
          if (candidates.length > maxDocumentChunks) throw documentTooLarge();
          if (end === characters.length) break;
        }
      }
    }
  }
  const passages = settings.mode === 'fullText' ? candidates
    : await rankDocumentPassages(text, candidates, settings.embeddingModel, settings.limit, access.embed, signal);
  if (textEncoder.encode(JSON.stringify(passages)).byteLength > maxDocumentContextBytes) throw documentTooLarge();
  return passages;
}

// ============================================================================
// Model Execution Loop (Blocking + SSE Streaming + Tool/Clarification Rounds)
// ============================================================================

type ReadResponseBody = (response: Response, limit: number) => Promise<Uint8Array | null>;
export type ModelMessage = { role: string; content: string | null; tool_calls?: ModelToolCall[]; tool_call_id?: string };
export type ModelResponse = (messages: ModelMessage[]) => Promise<Response | undefined>;

const maxSseFrame = 128 * 1024;
const maxToolCalls = 16;
const maxModelIterations = 4;

export const clarificationTool: ModelTool = {
  type: 'function',
  function: {
    name: 'request_clarification',
    description: 'Ask the user one question to resolve missing information. Call alone. Wait for their next message.',
    parameters: {
      type: 'object',
      properties: { question: { type: 'string', minLength: 1, maxLength: AIP_AGENTS_MAX_TEXT } },
      required: ['question'],
      additionalProperties: false,
    },
  },
};

async function* sseData(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      for (;;) {
        const boundary = /\r?\n\r?\n/.exec(buffer);
        if (!boundary) break;
        const event = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (event.length > maxSseFrame) throw studioExecutionFailed();
        const payload = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (!payload) continue;
        if (payload === '[DONE]') return;
        yield JSON.parse(payload);
      }
      if (buffer.length > maxSseFrame || done) throw studioExecutionFailed();
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function* modelFrames(response: Response, streaming: boolean, read: ReadResponseBody) {
  if (streaming) {
    if (!response.body) throw studioExecutionFailed();
    for await (const frame of sseData(response.body)) {
      if (!frame || frame.error) throw studioExecutionFailed();
      yield { message: frame.choices?.[0]?.delta, tokens: frame.usage?.total_tokens, finish: frame.choices?.[0]?.finish_reason };
    }
  } else {
    const bytes = await read(response, 512 * 1024);
    if (!bytes) throw studioExecutionFailed();
    const frame = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const message = frame?.choices?.[0]?.message;
    if (!isStudioRecord(message) || (typeof message.content !== 'string'
        && (!Array.isArray(message.tool_calls) || !message.tool_calls.length))) throw studioExecutionFailed();
    yield { message, tokens: frame.usage?.total_tokens, finish: frame.choices[0].finish_reason };
  }
}

function accumulateCalls(parts: Map<number, ModelToolCall>, toolCalls: unknown, streaming: boolean) {
  if (toolCalls === undefined || toolCalls === null) return;
  if (!Array.isArray(toolCalls) || toolCalls.length > maxToolCalls) throw studioExecutionFailed();
  for (const [position, item] of toolCalls.entries()) {
    if (!isStudioRecord(item) || (item.type !== undefined && item.type !== 'function')
        || (item.id !== undefined && typeof item.id !== 'string')) throw studioExecutionFailed();
    const index = streaming ? item.index : position;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= maxToolCalls) throw studioExecutionFailed();
    const call = parts.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
    if (typeof item.id === 'string') call.id += item.id;
    const fragment = item.function;
    if (fragment !== undefined) {
      if (!isStudioRecord(fragment)
        || (fragment.name !== undefined && typeof fragment.name !== 'string')
        || (fragment.arguments !== undefined && typeof fragment.arguments !== 'string')) throw studioExecutionFailed();
      if (typeof fragment.name === 'string') call.function.name += fragment.name;
      if (typeof fragment.arguments === 'string') call.function.arguments += fragment.arguments;
    }
    if (call.id.length > 256 || call.function.name.length > 128 || call.function.arguments.length > 24 * 1024) {
      throw studioExecutionFailed();
    }
    parts.set(index, call);
  }
}

export async function* studioGenerate(first: Response, next: ModelResponse, streaming: boolean, read: ReadResponseBody,
  tools: (calls: ModelToolCall[]) => Promise<ModelMessage[] | undefined>, signal: AbortSignal,
  identity: ContextIdentity, pause?: (question: string) => Promise<boolean>) {
  let response: Response | undefined = first;
  const transcript: ModelMessage[] = [];
  const seenCallIds = new Set<string>();
  let answer = '';
  let usage = 0;
  let usageComplete = true;
  for (let round = 1; round <= maxModelIterations; round++) {
    signal.throwIfAborted();
    if (!response) return { text: answer, usage: usageComplete ? usage : undefined };
    const parts = new Map<number, ModelToolCall>();
    let text = '';
    let tokens: number | undefined;
    let finish: string | undefined;
    for await (const frame of modelFrames(response, streaming, read)) {
      if (Number.isSafeInteger(frame.tokens) && frame.tokens >= 0) tokens = frame.tokens;
      if (typeof frame.finish === 'string') finish = frame.finish;
      accumulateCalls(parts, frame.message?.tool_calls, streaming);
      const addition = frame.message?.content;
      if (addition === undefined || addition === null || addition === '') continue;
      if (typeof addition !== 'string' || answer.length + addition.length > AIP_AGENTS_MAX_TEXT) throw studioExecutionFailed();
      text += addition;
      answer += addition;
      if (streaming) yield addition;
    }
    if (tokens === undefined || !Number.isSafeInteger(usage + tokens)) usageComplete = false;
    else usage += tokens;
    const calls = Array.from(parts).sort(([a], [b]) => a - b).map(([, call]) => call);
    if (!calls.length) {
      if (finish === 'tool_calls') throw studioExecutionFailed();
      return { text: answer, usage: usageComplete ? usage : undefined };
    }
    if (finish !== 'tool_calls' || new Set(calls.map(call => call.id)).size !== calls.length
        || calls.some(call => !call.id || !call.function.name || seenCallIds.has(call.id))) throw studioExecutionFailed();
    if (calls.some(call => call.function.name === clarificationTool.function.name)) {
      if (!pause || calls.length !== 1) throw studioExecutionFailed();
      let input: unknown;
      try { input = JSON.parse(calls[0].function.arguments); } catch { throw studioExecutionFailed(); }
      if (!isStudioRecord(input) || Object.keys(input).length !== 1 ||
          typeof input.question !== 'string' || !input.question.trim()) throw studioExecutionFailed();
      const suffix = (answer ? '\n\n' : '') + input.question;
      if (answer.length + suffix.length > AIP_AGENTS_MAX_TEXT) throw studioExecutionFailed();
      signal.throwIfAborted();
      if (await pause(input.question)) {
        signal.throwIfAborted();
        answer += suffix;
        if (streaming) yield suffix;
      }
      return { text: answer, usage: usageComplete ? usage : undefined };
    }
    if (round === maxModelIterations) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'AgentIterationsExceededLimit', {
        ...identity, details: 'The agent reached its maximum number of model iterations.',
      });
    }
    for (const call of calls) seenCallIds.add(call.id);
    const messages = await tools(calls);
    if (!messages) return { text: answer, usage: usageComplete ? usage : undefined };
    transcript.push({ role: 'assistant', content: text || null, tool_calls: calls }, ...messages);
    response = await next(transcript);
  }
  throw studioExecutionFailed();
}
