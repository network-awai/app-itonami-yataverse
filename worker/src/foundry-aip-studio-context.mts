import { executeQueryFunction, isAsyncQuery, type HostedQueryRegistry } from '../../src/osdk/async-query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { studioObjectContexts, validObjectOverride, type ContextIdentity, type ObjectContext,
  type ObjectOverride, type ObjectSetInput, type ObjectSource, type OpenObjectAccess } from './foundry-aip-studio-objects.mts';

import type { PlannedVariable } from './foundry-aip-studio-variables.mts';

export type ContextFunction = { apiName: string; functionRid: string; functionVersion: string; outputParameter?: string };
export type FunctionContext = { functionRid: string; functionVersion: string; retrievedPrompt: string };
export type StudioContexts = { objectContexts: ObjectContext[]; functionRetrievedContexts: FunctionContext[] };
export type StudioContextConfig = { contextFunctions?: ContextFunction[]; objectSources?: ObjectSource[];
  parameters?: Record<string, StudioParameter> };
export type StudioParameter = { parameterType: { type: 'string'; defaultValue?: string }
  | { type: 'objectSet'; expectedObjectTypes: string[] }; access: 'READ_ONLY' | 'READ_WRITE'; description?: string };
export type StudioInputs = Record<string, { type: 'string'; value: string } | ObjectSetInput>;
type Sources = { registry?: HostedQueryRegistry; allows: (rid: string) => boolean;
  principal: Readonly<{ issuer: string; subject: string; clientId?: string }>; openObjects: OpenObjectAccess };

const maxPrompt = 16 * 1024;
const functionRid = /^ri\.function-registry\.[A-Za-z0-9_-]+\.function\.[A-Za-z0-9_-]+$/;
const apiName = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
const sameLocator = (a: Pick<ContextFunction, 'functionRid' | 'functionVersion'>,
  b: Pick<ContextFunction, 'functionRid' | 'functionVersion'>) =>
  a.functionRid === b.functionRid && a.functionVersion === b.functionVersion;
export const studioConfigError = () => new StoreError(503, 'UNAVAILABLE', 'AipStudioUnavailable');
const invalid = (field: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { field });

export function isStudioRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function studioParameterDefinitions(configured: Record<string, StudioParameter> | undefined): Record<string, StudioParameter> {
  if (configured === undefined) return {};
  if (!isStudioRecord(configured)) throw studioConfigError();
  return Object.fromEntries(Object.entries(configured).map(([name, parameter]) => {
    if (!apiName.test(name) || (parameter?.access !== 'READ_ONLY' && parameter?.access !== 'READ_WRITE')
        || (parameter.description !== undefined && typeof parameter.description !== 'string')) throw studioConfigError();
    const type = parameter.parameterType;
    let parameterType: StudioParameter['parameterType'];
    if (type?.type === 'string' && (type.defaultValue === undefined
        || (typeof type.defaultValue === 'string' && type.defaultValue.length <= maxPrompt))) {
      parameterType = type.defaultValue === undefined ? { type: type.type } : { type: type.type, defaultValue: type.defaultValue };
    } else if (type?.type === 'objectSet' && Array.isArray(type.expectedObjectTypes) && type.expectedObjectTypes.length
        && type.expectedObjectTypes.length <= 16 && new Set(type.expectedObjectTypes).size === type.expectedObjectTypes.length
        && type.expectedObjectTypes.every(name => typeof name === 'string' && apiName.test(name))) {
      parameterType = { type: type.type, expectedObjectTypes: type.expectedObjectTypes };
    } else throw studioConfigError();
    return [name, { parameterType, access: parameter.access,
      ...(parameter.description === undefined ? {} : { description: parameter.description }) }];
  }));
}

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
        && input.value.length <= maxPrompt && Object.keys(input).length === 2) {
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
      || typeof source.apiName !== 'string' || !apiName.test(source.apiName)
      || typeof source.functionRid !== 'string' || !functionRid.test(source.functionRid)
      || typeof source.functionVersion !== 'string' || source.functionVersion.length === 0
      || source.functionVersion.length > 100
      || (source.outputParameter !== undefined && (typeof source.outputParameter !== 'string' || !apiName.test(source.outputParameter))) || config.slice(0, index).some(other => sameLocator(source, other)))) throw studioConfigError();
  return config;
}

function locate(source: ContextFunction, access: Sources, identity: ContextIdentity) {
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

export async function studioContexts(config: StudioContextConfig, access: Sources, identity: ContextIdentity,
  text: string, parameterInputs: StudioInputs, signal: AbortSignal, override?: unknown) {
  const locators = contextLocators(config.contextFunctions);
  const objectOverride: ObjectOverride[] = [];
  const functionOverride: Record<string, unknown>[] = [];
  if (override !== undefined) {
    if (!Array.isArray(override) || override.length > 16) throw invalid('contextsOverride');
    for (const item of override) {
      if (!isStudioRecord(item)) throw invalid('contextsOverride');
      if (item.type === 'functionRetrievedContext') functionOverride.push(item);
      else if (validObjectOverride(item)) objectOverride.push(item);
      else throw invalid('contextsOverride');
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
    if (functionOverride.length > locators.length) throw invalid('contextsOverride');
    const seen = new Set<ContextFunction>();
    functionRetrievedContexts = functionOverride.map(item => {
      const source = item?.type === 'functionRetrievedContext'
        && typeof item.functionRid === 'string' && typeof item.functionVersion === 'string'
        ? locators.find(candidate => candidate.functionRid === item.functionRid && candidate.functionVersion === item.functionVersion) : undefined;
      if (!source || seen.has(source) || typeof item.retrievedPrompt !== 'string') throw invalid('contextsOverride');
      locate(source, access, identity);
      seen.add(source);
      return { functionRid: source.functionRid, functionVersion: source.functionVersion, retrievedPrompt: item.retrievedPrompt };
    });
  } else {
    const queries = locators.map(source => ({ source, definition: locate(source, access, identity) }));
    functionRetrievedContexts = [];
    for (const { source, definition } of queries) {
      signal.throwIfAborted();
      const { value } = await executeQueryFunction(definition,
        { userInput: text, parameterInputs, caller: access.principal }, signal);
      signal.throwIfAborted();
      if (value === null) continue;
      if (typeof value !== 'string') throw new StoreError(502, 'INTERNAL', 'RagContextUnavailable');
      if (value.length > maxPrompt) throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
      if (source.outputParameter !== undefined) planned.push({ parameter: source.outputParameter, type: 'string', value });
      if (value === '') continue;
      functionRetrievedContexts.push({
        functionRid: source.functionRid, functionVersion: source.functionVersion, retrievedPrompt: value,
      });
    }
  }
  if (functionRetrievedContexts.some(context => context.retrievedPrompt.length > maxPrompt)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');
  }
  const contexts: StudioContexts = { objectContexts, functionRetrievedContexts };
  return { contexts, modelObjects, planned };
}
