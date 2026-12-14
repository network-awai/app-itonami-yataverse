// Shared Foundry text-to-embedding nearestNeighbors & embedding client helpers
// used by both Node OSDK server and Cloudflare Worker.
import { vectorValues } from '../ontology-vector-types.mts';
import { EMBEDDINGS_PATH, serveEmbeddings } from './llm-openai-proxy.mts';
import { nearestNeighborProperty, nearestNeighbors } from './nearest-neighbors.mts';
import { supportsNearestNeighbors } from './object-set-validation.mts';
import { evaluateObjectSet, type EvalContext, type ObjectSetResult } from './query.mts';
import { StoreError } from './store.mts';

type Json = Record<string, any>;
type Principal = { issuer: string; subject: string; clientId?: string };
type ReadBody = (body: Request | Response, limit: number) => Promise<Uint8Array | null>;
type VectorField = { objectType: string; property: string; embeddingModel?: unknown };
type ModelSelector = { objectType: string; property: string; model: string };
export type QueryEmbedding = (fields: VectorField[], text: string, dimension: number, signal?: AbortSignal) => Promise<number[]>;

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'EmbeddingModelUnavailable');
const invalid = (name: string) => new StoreError(400, 'INVALID_ARGUMENT', name);
const invalidResponse = () => new StoreError(502, 'UNAVAILABLE', 'InvalidEmbeddingResponse');
const maxTextBytes = 16 * 1024;
const maxRequests = 16;
const unarySets = new Set(['filter', 'searchAround', 'interfaceLinkSearchAround', 'asType', 'asBaseObjectTypes',
  'withProperties', 'nearestNeighbors']);
const compoundSets = new Set(['union', 'intersect', 'subtract']);

function configuredModels(raw: unknown) {
  const entries: unknown = raw === undefined
    ? []
    : Array.isArray(raw)
      ? raw
      : JSON.parse(typeof raw === 'string' ? raw : 'null');
  if (!Array.isArray(entries)) throw unavailable();
  const found = new Map<string, string>();
  for (const entry of entries as ModelSelector[]) {
    if (!entry || [entry.objectType, entry.property, entry.model].some(value =>
      typeof value !== 'string' || !value.trim() || value.length > 256)) throw unavailable();
    const key = JSON.stringify([entry.objectType, entry.property]);
    if (found.has(key)) throw unavailable();
    found.set(key, entry.model);
  }
  return found;
}

export type EmbedTexts = (model: string, texts: string[], dimension?: number, signal?: AbortSignal) => Promise<number[][]>;

export function requestEmbeddingTexts(request: Request, principal: Principal, read: ReadBody, binding: unknown,
  routes: unknown, bearer?: unknown): EmbedTexts {
  return async (model, texts, dimension, signal) => {
    if (texts.length < 1 || texts.length > 17 || texts.some(text => new TextEncoder().encode(text).byteLength > maxTextBytes)) {
      throw invalid('InvalidEmbeddingInput');
    }
    const url = new URL(EMBEDDINGS_PATH, request.url);
    const body = JSON.stringify({ model, input: texts.length === 1 ? texts[0] : texts, encoding_format: 'float' });
    const wrapped = new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(25_000), ...(signal ? [signal] : [])]) });
    const reply = await serveEmbeddings(wrapped, url, read, principal, binding, routes, bearer);
    if (!reply.ok) {
      await reply.body?.cancel();
      if (reply.status === 429) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'EmbeddingRateLimitExceeded');
      throw unavailable();
    }
    const bytes = await read(reply, texts.length === 1 ? 256 * 1024 : 2 * 1024 * 1024);
    if (!bytes) throw invalidResponse();
    let result;
    try { result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw invalidResponse(); }
    if (!Array.isArray(result?.data) || result.data.length !== texts.length) throw invalidResponse();
    const data = new Map<number, number[]>();
    for (const item of result.data) {
      const index = item?.index;
      if (!Number.isInteger(index) || index < 0 || index >= texts.length || data.has(index)
          || !vectorValues(item?.embedding, dimension)) throw invalidResponse();
      dimension ??= item.embedding.length;
      data.set(index, item.embedding);
    }
    return texts.map((_text, index) => data.get(index)!);
  };
}

export function requestEmbeddings(request: Request, principal: Principal, read: ReadBody, source: unknown,
  binding: unknown, routes: unknown, bearer?: unknown): QueryEmbedding {
  const send = requestEmbeddingTexts(request, principal, read, binding, routes, bearer);
  let configured: Map<string, string> | undefined;
  const responses = new Map<string, Promise<number[]>>();
  return async (fields, text, dimension, signal) => {
    try { configured ??= configuredModels(source); } catch { throw unavailable(); }
    const models = new Set(fields.map(field => {
      const explicit = configured!.get(JSON.stringify([field.objectType, field.property]));
      const declared = typeof field.embeddingModel === 'string' && field.embeddingModel ? field.embeddingModel : undefined;
      if (explicit && declared && explicit !== declared) throw unavailable();
      return explicit ?? declared;
    }));
    const [model] = models;
    if (models.size !== 1 || !model) throw unavailable();
    if (new TextEncoder().encode(text).byteLength > maxTextBytes) throw invalid('InvalidNearestNeighborsText');
    const key = JSON.stringify([model, dimension, text]);
    const existing = responses.get(key);
    if (existing) return existing;
    if (responses.size >= maxRequests) throw invalid('NearestNeighborsEmbeddingLimitExceeded');
    const task = send(model, [text], dimension, signal).then(([vector]) => vector);
    responses.set(key, task);
    return task;
  };
}

export async function searchByText(node: Json, input: ObjectSetResult, context: EvalContext, embed: QueryEmbedding,
  signal?: AbortSignal): Promise<ObjectSetResult> {
  if (!supportsNearestNeighbors(node) || node.query.type !== 'text') throw invalid('InvalidNearestNeighborsRequest');
  const { model } = context.store;
  const property = node.propertyIdentifier.apiName;
  const { type, dimension, config } = nearestNeighborProperty(input, model, property);
  const fieldFor = (typeName: string) => input.scope ? input.scope.mappings.get(typeName)?.[property] : property;
  const visible = input.hits.filter(hit => {
    const name = fieldFor(hit.type);
    return name !== undefined && hit.row[name] != null;
  });
  if (!visible.length) return { ...input, hits: [], hasRelevance: true };
  const fields = input.scope ? Array.from(new Set(visible.map(hit => hit.type))).map(objectType => {
    const name = fieldFor(objectType)!;
    const configured = model.objectTypes[objectType]?.properties[name]?.dataType;
    if (!configured || configured.type !== 'vector' || configured.dimension !== dimension) throw unavailable();
    return { objectType, property: name, embeddingModel: configured.embeddingModel };
  }) : [{ objectType: type.apiName, property, embeddingModel: config.embeddingModel }];
  const vector = await embed(fields, node.query.value, dimension, signal);
  signal?.throwIfAborted();
  return nearestNeighbors({ ...node, query: { type: 'vector', value: vector } }, { ...input, hits: visible }, model);
}

export async function prepareTextNeighbors(set: Json, context: EvalContext, embed: QueryEmbedding, signal?: AbortSignal) {
  const prepared = context.preparedObjectSets ??= new WeakMap();
  async function visit(node: Json) {
    if (prepared.has(node)) return;
    if (unarySets.has(node.type)) await visit(node.objectSet);
    if (compoundSets.has(node.type)) for (const child of node.objectSets) await visit(child);
    if (node.type !== 'nearestNeighbors' || node.query?.type !== 'text') return;
    const input = evaluateObjectSet(node.objectSet, context);
    prepared.set(node, await searchByText(node, input, context, embed, signal));
  }
  await visit(set);
}
