import { StoreError } from '../../src/osdk/store.mts';
import { isStudioRecord, studioConfigError, studioParameterDefinitions, type StudioParameter } from './foundry-aip-studio-context.mts';
import type { FunctionLocator } from './foundry-aip-studio-functions.mts';
import type { ObjectQueryOperation } from './foundry-aip-studio-object-query.mts';
import type { ObjectReference } from './foundry-aip-studio-objects.mts';

type StringValue = { type: 'string'; value: string };
type SetValue = { type: 'objectSet'; value: string };
export type VariableUpdates = Record<string, StringValue | SetValue>;
export type PlannedVariable = { parameter: string; type: 'string'; value: string }
  | { parameter: string; type: 'objectSet'; objectRids: string[] };
type TraceValue = StringValue | { type: 'rid'; rid: string };
type TraceOutput = { type: 'success'; output: TraceValue } | { type: 'failure'; correctionMessage: string };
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

const maxLength = 16 * 1024;
const maxVariables = 16;
const maxObjects = 128;

export function studioVariables(configured: Record<string, StudioParameter> | undefined, allowed: string[] | undefined,
  deterministic: PlannedVariable[], modelObjects: ObjectReference[]) {
  const definitions = studioParameterDefinitions(configured);
  const requested = allowed ?? [];
  if (!Array.isArray(requested) || requested.length > maxVariables || new Set(requested).size !== requested.length
      || requested.some(parameter => typeof parameter !== 'string' || !Object.hasOwn(definitions, parameter)
        || definitions[parameter].access !== 'READ_WRITE')) throw studioConfigError();
  const objects = new Map(modelObjects.map(object => [object.objectRid, object.objectType]));
  const byTool = new Map<string, string>();
  const updates = new Map<string, PlannedVariable>(deterministic.map(item => [item.parameter, item]));
  // An object-set trace records the RID for that call after the exchange commits.
  const accepted: Array<{ trace: ToolTrace; plan: PlannedVariable }> = [];
  const tools: ModelTool[] = requested.map((parameter, index) => {
    const definition = definitions[parameter];
    const type = definition.parameterType;
    const name = 'update_application_variable_' + index;
    byTool.set(name, parameter);
    const schema = type.type === 'string' ? { type: 'string', maxLength }
      : { type: 'array', items: { type: 'string' }, maxItems: maxObjects };
    const valueHint = type.type === 'string' ? 'Supply the new string value.'
      : 'Supply an array of object RIDs selected from the supplied Ontology context. An empty array clears the set.';
    return { type: 'function', function: {
      name, description: ['Update the application variable ' + parameter + '.', definition.description, valueHint].filter(Boolean).join(' '),
      parameters: { type: 'object', properties: { value: schema }, required: ['value'], additionalProperties: false },
    } };
  });
  function apply(call: ModelToolCall): ToolResult {
    const parameter = byTool.get(call.function.name);
    const trace: ToolTrace = { toolMetadata: { name: parameter ? 'Update application variable: ' + parameter : 'Update application variable',
      type: 'UPDATE_APPLICATION_VARIABLE' }, input: { inputs: parameter ? { parameter: { type: 'string', value: parameter } } : {} } };
    let plan: PlannedVariable | undefined;
    let message = 'This variable is unavailable for updates.';
    if (parameter) {
      const type = definitions[parameter].parameterType;
      let args: unknown;
      try { args = JSON.parse(call.function.arguments); } catch { /* invalid tool input */ }
      const value = isStudioRecord(args) && Object.keys(args).length === 1 ? args.value : undefined;
      if (type.type === 'string' && typeof value === 'string' && value.length <= maxLength) {
        plan = { parameter, type: 'string', value };
        trace.input.inputs.value = { type: 'string', value };
      } else if (type.type === 'objectSet' && Array.isArray(value) && value.length <= maxObjects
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

export const studioExecutionFailed = () => new StoreError(500, 'INTERNAL', 'SessionExecutionFailed');
