import { vectorDimension, vectorMetric, vectorValues, type VectorMetric } from '../ontology-vector-types.mts';
import type { OntologyModel } from './model.mts';
import { supportsNearestNeighbors } from './object-set-validation.mts';
import type { Hit, ObjectSetResult } from './query.mts';
import { pkKey, StoreError } from './store.mts';

type Json = Record<string, any>;
const maxComponents = 20_000_000;
const invalid = (errorName: string, parameters: Json = {}) =>
  new StoreError(400, 'INVALID_ARGUMENT', errorName, parameters);

export function vectorScorer(metric: VectorMetric, query: number[]): (value: number[]) => number | undefined {
  if (metric === 'COSINE_SIMILARITY') {
    const size = Math.hypot(...query);
    if (size === 0) throw invalid('InvalidNearestNeighborsVector');
    const unit = query.map(value => value / size);
    return vector => {
      const length = Math.hypot(...vector);
      if (length === 0) return undefined;
      let cosine = 0;
      for (let i = 0; i < unit.length; i++) cosine += unit[i] * (vector[i] / length);
      return Math.max(Number.EPSILON, Math.min(1, (cosine + 1) / 2));
    };
  }
  if (metric === 'DOT_PRODUCT') {
    return vector => {
      let dot = 0;
      for (let i = 0; i < query.length; i++) dot += query[i] * vector[i];
      return dot >= 0 ? 1 + dot : 1 / (1 - dot);
    };
  }
  return vector => {
    let squared = 0;
    for (let i = 0; i < query.length; i++) squared += (query[i] - vector[i]) ** 2;
    return 1 / (1 + Math.sqrt(squared));
  };
}

export function nearestNeighborProperty(input: ObjectSetResult, model: OntologyModel, apiName: string) {
  const [typeName] = input.types;
  const type = input.scope?.type ?? (input.types.size === 1 ? model.objectTypes[typeName] : undefined);
  if (!type) throw invalid('UnsupportedNearestNeighborsObjectTypes');
  if (!Object.hasOwn(type.properties, apiName)) throw invalid('PropertyNotFound', { objectType: type.apiName, property: apiName });
  const config = type.properties[apiName].dataType;
  const metric = Array.isArray(config.supportsSearchWith) ? config.supportsSearchWith[0]?.value : undefined;
  if (config.type !== 'vector' || !vectorDimension(config.dimension) || !vectorMetric(metric)) {
    throw invalid('PropertyDoesNotSupportNearestNeighbors', { objectType: type.apiName, property: apiName });
  }
  return { type, config, dimension: config.dimension, metric };
}

export function nearestNeighbors(node: Json, input: ObjectSetResult, model: OntologyModel): ObjectSetResult {
  if (!supportsNearestNeighbors(node)) throw invalid('InvalidNearestNeighborsRequest');
  const { apiName } = node.propertyIdentifier;
  const { type, dimension, metric } = nearestNeighborProperty(input, model, apiName);
  if (node.query.type === 'text') {
    throw new StoreError(503, 'UNAVAILABLE', 'EmbeddingModelUnavailable', { objectType: type.apiName, property: apiName });
  }
  if (!vectorValues(node.query.value, dimension)) {
    throw invalid('InvalidNearestNeighborsVectorDimension', { expectedDimension: dimension, actualDimension: node.query.value.length });
  }
  if (input.hits.length * dimension > maxComponents) {
    throw invalid('NearestNeighborsScanLimitExceeded', { maxComponents });
  }
  const score = vectorScorer(metric, node.query.value);
  const scored: { hit: Hit; score: number; key: string }[] = [];
  for (const hit of input.hits) {
    const field = input.scope ? input.scope.mappings.get(hit.type)?.[apiName] : apiName;
    const value = field === undefined ? undefined : hit.row[field];
    if (value == null) continue;
    if (!vectorValues(value, dimension)) {
      throw invalid('InvalidStoredVector', { objectType: hit.type, property: apiName });
    }
    const relevance = score(value);
    if (relevance === undefined || (node.similarityThreshold !== undefined && relevance < node.similarityThreshold)) continue;
    const key = hit.type + '\0' + pkKey(hit.row[model.objectTypes[hit.type].primaryKey]);
    scored.push({ hit, score: relevance, key });
  }
  scored.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { ...input, hits: scored.slice(0, node.numNeighbors).map(({ hit, score }) => ({ ...hit, score })), hasRelevance: true };
}
