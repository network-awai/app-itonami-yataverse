import { supportsWhere } from '../../src/osdk/object-set-validation.mts';
import { wireObject } from '../../src/osdk/object-wire.mts';
import { aggregate, evaluateObjectSet, findLink, objectRid, order } from '../../src/osdk/query.mts';
import { StoreError, type PrimaryKey } from '../../src/osdk/store.mts';
import { isStudioRecord, studioConfigError, studioParameterDefinitions, type StudioParameter } from './foundry-aip-studio-context.mts';
import { printableStudioProperty, type ObjectAccess } from './foundry-aip-studio-objects.mts';
import type { ModelTool, ModelToolCall, ToolResult, ToolTrace } from './foundry-aip-studio-variables.mts';
import { supportsGroup, supportsMetric } from './foundry-object-sets.mts';

export type ObjectQueryOperation = 'loadObjects' | 'aggregate';
export type StudioObjectQueryAccess = {
  allows: (operation: ObjectQueryOperation) => boolean;
  open: (operation: ObjectQueryOperation) => Promise<ObjectAccess>;
};
type Source = { objectType: string; properties: string[]; links?: string[]; limit?: number; outputParameter?: string };
export type ObjectQueryConfig = { sources: Source[] };

const apiName = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const text = (value: string) => ({ type: 'string' as const, value });
const maxBytes = 16 * 1024;
const encoder = new TextEncoder();
const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidObjectQuery');

function names(value: unknown, cap: number): value is string[] {
  return Array.isArray(value) && value.length <= cap && new Set(value).size === value.length
    && value.every(name => typeof name === 'string' && apiName.test(name) && !name.startsWith('__')
      && name !== 'constructor' && name !== 'prototype');
}

function configuredSources(raw: ObjectQueryConfig | undefined, parameters: Record<string, StudioParameter> | undefined) {
  const sources = new Map<string, Source>();
  if (raw === undefined) return sources;
  if (!Array.isArray(raw?.sources) || raw.sources.length > 8) throw studioConfigError();
  const definitions = studioParameterDefinitions(parameters);
  for (const source of raw.sources) {
    if (!source || !names([source.objectType], 1) || sources.has(source.objectType)
        || !names(source.properties, 32) || (source.links !== undefined && !names(source.links, 16))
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

function filterProperties(where: unknown, fields: Set<string>): boolean {
  if (!isStudioRecord(where)) return false;
  if (where.type === 'and' || where.type === 'or') {
    return Array.isArray(where.value) && where.value.every(item => filterProperties(item, fields));
  }
  if (where.type === 'not') return filterProperties(where.value, fields);
  return where.propertyIdentifier === undefined && typeof where.field === 'string' && fields.has(where.field);
}

function filter(set: Record<string, unknown>, where: unknown, fields: Set<string>) {
  if (where === undefined) return set;
  if (!supportsWhere(where, 0, 6) || !filterProperties(where, fields)) throw invalid();
  return { type: 'filter', objectSet: set, where };
}

function fieldSelection(source: Source, objectAccess: ObjectAccess) {
  const type = objectAccess.context.store.model.objectTypes[source.objectType];
  if (!type || !source.properties.every(name => Object.hasOwn(type.properties, name)
      && printableStudioProperty(type.properties[name].dataType))) throw studioConfigError();
  return { type, fields: new Set(source.properties) };
}

async function runQuery(initial: Source, sources: Map<string, Source>, args: Record<string, unknown>,
  operation: ObjectQueryOperation, open: StudioObjectQueryAccess['open']): Promise<{
  value: unknown; objects?: ToolResult['objects']; plan?: ToolResult['plan'];
}> {
  const hops = args.traverse ?? [];
  if (!Array.isArray(hops) || hops.length > 3 || (args.limit !== undefined && (!Number.isInteger(args.limit)
      || typeof args.limit !== 'number' || args.limit < 1 || args.limit > 32))) throw invalid();
  const opened = await open(operation);
  const model = opened.context.store.model;
  let source = initial;
  let selection = fieldSelection(source, opened);
  let set = filter({ type: 'base', objectType: source.objectType }, args.where, selection.fields);
  for (const hop of hops) {
    if (!isStudioRecord(hop) || Object.keys(hop).some(key => key !== 'link' && key !== 'where')
        || typeof hop.link !== 'string' || !source.links?.includes(hop.link)) throw invalid();
    const link = findLink(model, source.objectType, hop.link);
    const target = sources.get(link.targetType);
    if (!target) throw invalid();
    source = target;
    selection = fieldSelection(source, opened);
    set = filter({ type: 'searchAround', objectSet: set, link: hop.link }, hop.where, selection.fields);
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
          && typeof group.field === 'string' && fields.has(group.field))) throw invalid();
    return {
      value: aggregate(result, model, { aggregation: metrics, groupBy: groups }),
    };
  }

  const selected = args.select ?? source.properties;
  if (args.groupBy !== undefined || !names(selected, 32) || !selected.every(name => fields.has(name))) throw invalid();
  const limit = Math.min(source.limit ?? 10, typeof args.limit === 'number' ? args.limit : 32);
  const hits = order(result.hits, model, undefined).slice(0, limit);
  const objects = hits.map(hit => {
    const rid = objectRid(model, hit.type, hit.row[type.primaryKey] as PrimaryKey);
    const wire = selected.length ? wireObject(model, hit.type, hit.row, selected, true) : {};
    return { objectRid: rid, objectType: hit.type, properties: Object.fromEntries(selected.flatMap(name =>
      Object.hasOwn(wire, name) ? [[name, wire[name]]] : [])) };
  });
  return { value: { objects, totalCount: result.hits.length }, objects,
    ...(source.outputParameter ? { plan: { type: 'objectSet' as const, parameter: source.outputParameter,
      objectRids: objects.map(object => object.objectRid) } } : {}) };
}

export function studioObjectQueryTools(raw: ObjectQueryConfig | undefined, parameters: Record<string, StudioParameter> | undefined,
  access: StudioObjectQueryAccess) {
  const sources = configuredSources(raw, parameters);
  const commands = new Map<string, Source>();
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
      const where = { type: 'object', description:
        'Foundry filter, for example { "type": "eq", "field": "label", "value": "Open" }. Combine filters with and, or, not.' };
      tools.push({ type: 'function', function: { name,
        description: 'Query ' + source.objectType + '. Allowed properties: ' + source.properties.join(', ')
          + '. Allowed links: ' + (source.links ?? []).join(', ')
          + (canLoad ? '' : '. Include aggregation; only aggregate access is available.'),
        parameters: { type: 'object', additionalProperties: false, properties: {
          where,
          traverse: { type: 'array', maxItems: 3, items: { type: 'object', required: ['link'],
            additionalProperties: false, properties: { link: { type: 'string' }, where } } },
          ...(canLoad ? { select: { type: 'array', maxItems: 32, items: { type: 'string' } },
            limit: { type: 'integer', minimum: 1, maximum: 32 } } : {}),
          ...(canAggregate ? { aggregation: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object' },
            description: 'Foundry metrics such as { "type": "count" } or { "type": "sum", "field": "amount" }.' },
            groupBy: { type: 'array', maxItems: 3, items: { type: 'object' },
              description: 'Foundry grouping such as { "type": "exact", "field": "status", "maxGroupCount": 20 }.' } } : {}),
        } },
      } });
    }
  }

  async function call(modelCall: ModelToolCall, signal: AbortSignal): Promise<ToolResult | undefined> {
    const source = commands.get(modelCall.function.name);
    if (!source) return;
    const trace: ToolTrace = { objectOperation: 'loadObjects', toolMetadata: { type: 'OBJECT_QUERY', name: 'Query ' + source.objectType },
      input: { inputs: {} } };
    const failure = (message: string) => {
      trace.output = { type: 'failure', correctionMessage: message };
      return { trace, content: message };
    };
    try {
      const input = modelCall.function.arguments;
      if (encoder.encode(input).length > maxBytes) throw invalid();
      const args: unknown = JSON.parse(input);
      if (!isStudioRecord(args) || Object.keys(args).some(key =>
        !['where', 'traverse', 'select', 'limit', 'aggregation', 'groupBy'].includes(key))
          || (args.aggregation !== undefined && (!Array.isArray(args.aggregation) || !args.aggregation.length))) throw invalid();
      const operation = args.aggregation === undefined ? 'loadObjects' : 'aggregate';
      trace.objectOperation = operation;
      trace.input.inputs.operation = text(operation);
      if (!access.allows(operation)) return failure('This Ontology query operation is unavailable.');
      signal.throwIfAborted();
      const { value, objects, plan } = await runQuery(source, sources, args, operation, open);
      signal.throwIfAborted();
      const content = JSON.stringify(value);
      if (encoder.encode(content).length > maxBytes) return failure('Narrow the Object Query to fit the tool result limit.');
      trace.output = { type: 'success', output: text('Object Query completed.') };
      return { trace, content, plan, objects };
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof StoreError || error instanceof SyntaxError)) throw error;
      return failure('Supply an available Ontology query with allowed properties, links, and options.');
    }
  }

  return { tools, call };
}
