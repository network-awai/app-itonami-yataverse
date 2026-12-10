import {
  isRecord, isTimeSeriesProperty, NANOS_PER_MILLISECOND, seriesForProperty, timestampNanos,
  type PublishedSeries, type SeriesPoint,
} from '../../src/osdk/time-series.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { aggregateTimeSeries, type TimeBounds } from './foundry-time-series-aggregate.mts';

export const TIME_SERIES_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/timeseries\/([^/]+)\/(firstPoint|lastPoint|streamPoints|latestValue|streamValues)$/;

const relativeUnits = {
  MILLISECONDS: 1n, SECONDS: 1_000n, MINUTES: 60_000n, HOURS: 3_600_000n, DAYS: 86_400_000n, WEEKS: 604_800_000n,
};

function relativeInstant(value: unknown, now: Date): bigint | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 3 || (value.when !== 'BEFORE' && value.when !== 'AFTER')
      || typeof value.unit !== 'string' || typeof value.value !== 'number' || !Number.isSafeInteger(value.value) || value.value < 0) return undefined;
  const quantity = value.when === 'BEFORE' ? -value.value : value.value;
  if (Object.hasOwn(relativeUnits, value.unit)) {
    const millis = BigInt(now.getTime()) + BigInt(quantity) * relativeUnits[value.unit as keyof typeof relativeUnits];
    return millis * NANOS_PER_MILLISECOND;
  }
  if (value.unit !== 'MONTHS' && value.unit !== 'YEARS') return undefined;
  const end = new Date(now);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + quantity * (value.unit === 'YEARS' ? 12 : 1));
  if (!Number.isFinite(end.getTime())) return undefined;
  const last = new Date(end);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  end.setUTCDate(Math.min(day, last.getUTCDate()));
  return Number.isFinite(end.getTime()) ? BigInt(end.getTime()) * NANOS_PER_MILLISECOND : undefined;
}

function invalidRange() {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidRangeQuery');
}

function pointIndex(points: readonly SeriesPoint[], bound: bigint): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (timestampNanos(points[mid].time)! < bound) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function timeBounds(body: Record<string, unknown>, now: Date): TimeBounds {
  if (!Object.hasOwn(body, 'range')) return {};
  const { range } = body;
  if (!isRecord(range) || Object.keys(range).some(key => !['type', 'startTime', 'endTime'].includes(key))
      || (range.type !== 'absolute' && range.type !== 'relative')) throw invalidRange();
  const toInstant = range.type === 'absolute' ? timestampNanos : (value: unknown) => relativeInstant(value, now);
  const start = toInstant(range.startTime);
  const end = toInstant(range.endTime);
  if ((Object.hasOwn(range, 'startTime') && start === undefined) || (Object.hasOwn(range, 'endTime') && end === undefined)
      || (start !== undefined && end !== undefined && start > end)) throw invalidRange();
  return { start, end };
}

function pointJson({ time, value }: SeriesPoint): string {
  // SDK 2.96 counts braces while parsing the stream, including within JSON quoted strings.
  const json = JSON.stringify(value);
  const escaped = typeof value === 'string' ? json.replaceAll('{', '\\u007b').replaceAll('}', '\\u007d') : json;
  return `{"time":${JSON.stringify(time)},"value":${escaped}}`;
}

function streamPoints(points: readonly SeriesPoint[], [start, end]: [number, number]) {
  const encode = new TextEncoder();
  let index = start;
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encode.encode('{"data":['));
    },
    pull(controller) {
      if (index === end) {
        controller.enqueue(encode.encode(']}'));
        controller.close();
        return;
      }
      const batchEnd = Math.min(index + 64, end);
      let batch = '';
      for (; index < batchEnd; index++) batch += (index === start ? '' : ',') + pointJson(points[index]);
      controller.enqueue(encode.encode(batch));
    },
  }), { headers: { 'content-type': 'application/json' } });
}

export function readTimeSeries(
  store: EvalContext['store'], catalog: ReadonlyMap<string, PublishedSeries> | undefined,
  route: RegExpExecArray, body: Record<string, unknown> | undefined, now: Date,
): Response {
  let typeName, rawKey, property;
  try { [typeName, rawKey, property] = route.slice(2, 5).map(decodeURIComponent); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
  const operation = route[5];
  const type = store.type(typeName);
  const primaryKey = store.primaryKey(type.apiName, rawKey);
  const row = store.get(type.apiName, primaryKey);
  if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: type.apiName, primaryKey });
  const propertyType = Object.hasOwn(type.properties, property) ? type.properties[property].dataType.type : '';
  if (!isTimeSeriesProperty(propertyType)
      || (propertyType === 'geotimeSeriesReference' && ['streamPoints', 'firstPoint', 'lastPoint'].includes(operation))) {
    throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType: type.apiName, property });
  }
  const series = seriesForProperty(propertyType, row[property], catalog);
  if (!series) throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFoundOnObject', { objectType: type.apiName, primaryKey, property });
  const { points } = series;
  if (body) {
    const keys = operation === 'streamPoints' ? ['range', 'aggregate'] : ['range'];
    if (Object.keys(body).some(key => !keys.includes(key))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedTimeSeriesQuery');
    }
    const { start, end } = timeBounds(body, now);
    if (Object.hasOwn(body, 'aggregate')) {
      const aggregated = aggregateTimeSeries(series, body.aggregate, { start, end });
      return streamPoints(aggregated, [0, aggregated.length]);
    }
    return streamPoints(points, [
      start === undefined ? 0 : pointIndex(points, start),
      end === undefined ? points.length : pointIndex(points, end),
    ]);
  }
  const point = operation === 'firstPoint' ? points[0] : points.at(-1);
  return point ? Response.json(point) : new Response(null, { status: 204 });
}
