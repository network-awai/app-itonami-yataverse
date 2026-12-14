import { field, record, scalar } from './object-set-validation.mts';
import { validAggregationDuration } from './query.mts';
import { StoreError } from './store.mts';

type Json = Record<string, any>;

function aggregationField(spec: Json) {
  return field(spec) && !(spec.field !== undefined && spec.propertyIdentifier !== undefined);
}

export function supportsGroup(spec: unknown): boolean {
  if (!record(spec) || !aggregationField(spec)) return false;
  switch (spec.type) {
    case 'exact': return (spec.defaultValue === undefined || scalar(spec.defaultValue))
      && (spec.includeNullValues === undefined || typeof spec.includeNullValues === 'boolean')
      && (spec.maxGroupCount === undefined || (Number.isSafeInteger(spec.maxGroupCount) && spec.maxGroupCount >= 0));
    case 'fixedWidth': return typeof spec.fixedWidth === 'number' && Number.isFinite(spec.fixedWidth) && spec.fixedWidth > 0;
    case 'duration': return validAggregationDuration(spec);
    case 'ranges': return Array.isArray(spec.ranges) && spec.ranges.every((range: unknown) => record(range)
      && (range.startValue === undefined || scalar(range.startValue))
      && (range.endValue === undefined || scalar(range.endValue)));
    default: return false;
  }
}

const aggregationTypes = ['count', 'exactDistinct', 'approximateDistinct', 'min', 'max', 'avg', 'sum', 'approximatePercentile'];

export function supportsMetric(metric: unknown, direct: boolean): boolean {
  if (!record(metric) || !aggregationTypes.includes(metric.type) || (metric.type !== 'count' && !aggregationField(metric))
      || (metric.name !== undefined && typeof metric.name !== 'string')
      || (metric.direction !== undefined && !['ASC', 'DESC', 'asc', 'desc'].includes(metric.direction))) return false;
  const percentile = metric.approximatePercentile;
  if (percentile === undefined) return !direct || metric.type !== 'approximatePercentile';
  return typeof percentile === 'number' && percentile >= 0 && percentile <= 1;
}

export function validateAggregateOptions(body: Json, direct = false) {
  if ((body.aggregation !== undefined && (!Array.isArray(body.aggregation) || !body.aggregation.every(metric => supportsMetric(metric, direct))))
    || (body.groupBy !== undefined && (!Array.isArray(body.groupBy) || !body.groupBy.every(supportsGroup)))
    || (body.accuracy !== undefined && !['REQUIRE_ACCURATE', 'ALLOW_APPROXIMATE'].includes(body.accuracy))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedAggregation');
  }
}
