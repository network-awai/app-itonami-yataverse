import { executeQueryFunction, isAsyncQuery, type HostedQueryRegistry, type QueryFunction } from '../../src/osdk/async-query.mts';
import { isStudioRecord, studioConfigError, type StudioInputs } from './foundry-aip-studio-context.mts';
import type { ModelTool, ModelToolCall, ToolTrace } from './foundry-aip-studio-variables.mts';

export type FunctionLocator = { apiName: string; functionRid: string; functionVersion?: string; ontology?: string };
type FunctionTool = FunctionLocator & { description?: string; parametersFromVariables?: Record<string, string> };
export type OpenFunctionTool = (source: FunctionLocator) => QueryFunction | undefined;
type Input = { schema: Record<string, unknown>; accepts: (value: unknown) => boolean };

const namePattern = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
const ridPattern = /^ri\.function-registry\.[A-Za-z0-9_-]+\.function\.[A-Za-z0-9_-]+$/;
const maxPayload = 8 * 1024;
const encoder = new TextEncoder();
const stringInput: Input = { schema: { type: 'string', maxLength: maxPayload },
  accepts: value => typeof value === 'string' && value.length <= maxPayload };
const booleanInput: Input = { schema: { type: 'boolean' }, accepts: value => typeof value === 'boolean' };
const numberInput: Input = { schema: { type: 'number' },
  accepts: value => typeof value === 'number' && Number.isFinite(value) };
const integer: Input = { schema: { type: 'integer' }, accepts: Number.isSafeInteger };
const scalar: Readonly<Record<string, Input>> = {
  string: stringInput, rid: stringInput, date: stringInput, timestamp: stringInput,
  boolean: booleanInput, float: numberInput, double: numberInput, byte: integer, short: integer, integer, long: integer,
};

function parameterType(data: unknown, depth = 0): Input | undefined {
  if (!isStudioRecord(data) || typeof data.type !== 'string' || depth > 4) return;
  if (Object.hasOwn(scalar, data.type)) return scalar[data.type];
  const item = data.type === 'array' || data.type === 'set' ? parameterType(data.subType, depth + 1) : undefined;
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

function config(source: FunctionTool) {
  if (!isStudioRecord(source) || typeof source.apiName !== 'string' || !namePattern.test(source.apiName)
      || typeof source.functionRid !== 'string' || !ridPattern.test(source.functionRid)
      || (source.functionVersion !== undefined && (typeof source.functionVersion !== 'string'
        || !source.functionVersion || source.functionVersion.length > 100))
      || (source.ontology !== undefined && (typeof source.ontology !== 'string'
        || !/^[a-zA-Z0-9_.-]{1,256}$/.test(source.ontology)))
      || (source.description !== undefined && (typeof source.description !== 'string' || source.description.length > 2048))
      || (source.parametersFromVariables !== undefined && (!isStudioRecord(source.parametersFromVariables)
        || Object.entries(source.parametersFromVariables).some(([parameter, variable]) => !namePattern.test(parameter)
          || typeof variable !== 'string' || !namePattern.test(variable))))) throw studioConfigError();
  return source;
}

function traceValue(value: unknown): { type: 'string'; value: string } {
  return { type: 'string', value: typeof value === 'string' ? value : JSON.stringify(value) };
}

export function studioFunctionTools(raw: FunctionTool[] | undefined, parameterInputs: StudioInputs, open: OpenFunctionTool) {
  if (raw !== undefined && (!Array.isArray(raw) || raw.length > 8)) throw studioConfigError();
  const commands = new Map<string, { source: FunctionLocator; query: QueryFunction;
    supplied: Record<string, Input>; bound: Record<string, unknown> }>();
  const tools: ModelTool[] = [];
  for (const [index, item] of (raw ?? []).entries()) {
    const settings = config(item);
    const { apiName, functionRid, functionVersion, ontology } = settings;
    const source = { apiName, functionRid, functionVersion, ontology };
    const query = open(source);
    if (!query) continue;
    const bound: Record<string, unknown> = Object.create(null);
    const supplied: Record<string, Input> = Object.create(null);
    const bindings = new Map(Object.entries(settings.parametersFromVariables ?? {}));
    const required: string[] = [];
    for (const [name, parameter] of Object.entries(query.parameters)) {
      const input = parameterType(parameter.dataType);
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
    tools.push({ type: 'function', function: { name, description: settings.description ?? query.description ?? query.displayName ?? apiName,
      parameters: { type: 'object', properties: Object.fromEntries(Object.entries(supplied).map(([key, input]) => {
        const description = query.parameters[key].description;
        return [key, { ...input.schema, ...(description ? { description } : {}) }];
      })), required, additionalProperties: false },
    } });
  }

  async function call(modelCall: ModelToolCall, signal: AbortSignal) {
    const command = commands.get(modelCall.function.name);
    if (!command) return;
    const { query, supplied, bound, source } = command;
    const trace: ToolTrace = { functionSource: source, toolMetadata: { type: 'FUNCTION', name: query.displayName ?? query.apiName },
      input: { inputs: {} } };
    const failure = (message: string) => {
      trace.output = { type: 'failure', correctionMessage: message };
      return { trace, content: message };
    };
    const rawArguments = modelCall.function.arguments;
    if (encoder.encode(rawArguments).length > maxPayload) return failure('Function arguments are too large.');
    let args: unknown;
    try { args = JSON.parse(rawArguments); } catch { return failure('Provide valid JSON function arguments.'); }
    if (!isStudioRecord(args) || Object.entries(args).some(([key, value]) => !supplied[key]?.accepts(value))
        || Object.keys(supplied).some(key => query.parameters[key].required && !Object.hasOwn(args, key))) {
      return failure('Provide the configured function arguments with the declared types.');
    }
    const parameters = { ...args, ...bound };
    if (encoder.encode(JSON.stringify(parameters)).length > maxPayload) return failure('Function arguments are too large.');
    trace.input.inputs = Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key, traceValue(value)]));
    signal.throwIfAborted();
    try {
      const { value } = await executeQueryFunction(query, parameters, signal);
      signal.throwIfAborted();
      const content = JSON.stringify(value);
      if (content === undefined || encoder.encode(content).length > maxPayload) return failure('Function result is too large.');
      trace.output = { type: 'success', output: traceValue(value) };
      return { trace, content };
    } catch {
      signal.throwIfAborted();
      return failure('The function did not return a result.');
    }
  }
  return { tools, call };
}
