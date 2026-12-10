import { isRecord, NANOS_PER_MILLISECOND, timestampNanos, type PublishedSeries, type SeriesPoint } from '../../src/osdk/time-series.mts';
import { StoreError } from '../../src/osdk/store.mts';

const DURATION_NANOS = {
  NANOSECONDS: 1n, SECONDS: 1_000_000_000n, MINUTES: 60_000_000_000n,
  HOURS: 3_600_000_000_000n, DAYS: 86_400_000_000_000n, WEEKS: 604_800_000_000_000n,
};
const METHODS = [
  'SUM', 'MEAN', 'STANDARD_DEVIATION', 'MAX', 'MIN', 'PERCENT_CHANGE', 'DIFFERENCE', 'PRODUCT', 'COUNT', 'FIRST', 'LAST',
] as const;

type Method = typeof METHODS[number];
type Window = { type: 'cumulative' } | { type: 'duration'; nanos: bigint } | { type: 'pointsCount'; count: number }
  | { type: 'periodic'; nanos: bigint; alignment: bigint; windowType: 'START' | 'END' };
type Moments = { count: number; mean: number; deviation: number };
export type TimeBounds = { start?: bigint; end?: bigint };

function invalidAggregate() {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTimeSeriesAggregation');
}

function hasExpectedKeys(value: Record<string, unknown>, ...allowed: string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

function duration(value: unknown, rolling: boolean): bigint {
  if (!isRecord(value) || !hasExpectedKeys(value, ...(rolling ? ['type', 'unit', 'value'] : ['unit', 'value']))
      || typeof value.unit !== 'string' || !Object.hasOwn(DURATION_NANOS, value.unit)
      || typeof value.value !== 'number' || !Number.isSafeInteger(value.value) || value.value <= 0) throw invalidAggregate();
  return BigInt(value.value) * DURATION_NANOS[value.unit as keyof typeof DURATION_NANOS];
}

function parseWindow(window: unknown): Window {
  if (!isRecord(window)) throw invalidAggregate();
  switch (window.type) {
    case 'cumulative':
      if (!hasExpectedKeys(window, 'type')) throw invalidAggregate();
      return { type: 'cumulative' };
    case 'rolling': {
      if (!hasExpectedKeys(window, 'type', 'windowSize') || !isRecord(window.windowSize)) throw invalidAggregate();
      const { windowSize } = window;
      if (windowSize.type === 'duration') return { type: 'duration', nanos: duration(windowSize, true) };
      if (windowSize.type !== 'pointsCount' || !hasExpectedKeys(windowSize, 'type', 'count')
          || typeof windowSize.count !== 'number' || !Number.isSafeInteger(windowSize.count) || windowSize.count <= 0) throw invalidAggregate();
      return { type: 'pointsCount', count: windowSize.count };
    }
    case 'periodic': {
      if (!hasExpectedKeys(window, 'type', 'windowSize', 'windowType', 'alignmentTimestamp')
          || (window.windowType !== 'START' && window.windowType !== 'END')) throw invalidAggregate();
      const alignment = Object.hasOwn(window, 'alignmentTimestamp') ? timestampNanos(window.alignmentTimestamp) : 0n;
      if (alignment === undefined) throw invalidAggregate();
      return { type: 'periodic', nanos: duration(window.windowSize, false), alignment, windowType: window.windowType };
    }
    default: throw invalidAggregate();
  }
}

/** Build summaries once so a wide rolling window never rescans its points. */
function windowSummary<T>(values: readonly T[], combine: (left: T, right: T) => T): (start: number, end: number) => T {
  let size = 1;
  while (size < values.length) size *= 2;
  const tree = new Array<T | undefined>(size * 2);
  const merge = (left: T | undefined, right: T | undefined) =>
    left === undefined ? right : right === undefined ? left : combine(left, right);
  for (let i = 0; i < values.length; i++) tree[size + i] = values[i];
  for (let i = size - 1; i > 0; i--) tree[i] = merge(tree[i * 2], tree[i * 2 + 1]);

  return (start, end) => {
    let left: T | undefined;
    let right: T | undefined;
    let lo = size + start;
    let hi = size + end;
    while (lo < hi) {
      if (lo % 2 !== 0) left = merge(left, tree[lo++]);
      if (hi % 2 !== 0) right = merge(tree[--hi], right);
      lo = Math.floor(lo / 2);
      hi = Math.floor(hi / 2);
    }
    return merge(left, right)!;
  };
}

function combineMoments(left: Moments, right: Moments): Moments {
  const count = left.count + right.count;
  const leftWeight = left.count / count;
  const rightWeight = right.count / count;
  const betweenWeight = Math.sqrt(leftWeight * rightWeight);
  return {
    count,
    mean: left.mean * leftWeight + right.mean * rightWeight,
    deviation: Math.hypot(
      left.deviation * Math.sqrt(leftWeight), right.deviation * Math.sqrt(rightWeight),
      right.mean * betweenWeight - left.mean * betweenWeight,
    ),
  };
}

function aggregateValue(method: Method, values: number[]): (start: number, end: number) => number {
  switch (method) {
    case 'SUM': return windowSummary(values, (left, right) => left + right);
    case 'MIN': return windowSummary(values, Math.min);
    case 'MAX': return windowSummary(values, Math.max);
    case 'PRODUCT': return windowSummary(values, (left, right) => left === 0 || right === 0 ? 0 : left * right);
    case 'MEAN':
    case 'STANDARD_DEVIATION': {
      const stats = windowSummary(values.map(mean => ({ count: 1, mean, deviation: 0 })), combineMoments);
      if (method === 'MEAN') return (start, end) => stats(start, end).mean;
      return (start, end) => stats(start, end).deviation;
    }
    case 'COUNT': return (start, end) => end - start;
    case 'FIRST': return start => values[start];
    case 'LAST': return (_start, end) => values[end - 1];
    case 'DIFFERENCE': return (start, end) => values[end - 1] - values[start];
    case 'PERCENT_CHANGE': return (start, end) => {
      const first = values[start];
      const last = values[end - 1];
      const delta = last - first;
      return Number.isFinite(delta) ? delta / first : last / first - 1;
    };
  }
}

function periodicLabel(instant: bigint, window: Extract<Window, { type: 'periodic' }>): bigint {
  const offset = instant - window.alignment;
  let index = offset / window.nanos;
  const remainder = offset % window.nanos;
  if (window.windowType === 'START' && remainder < 0n) index--;
  if (window.windowType === 'END' && remainder > 0n) index++;
  return window.alignment + index * window.nanos;
}

function timestampForLabel(instant: bigint): string {
  const subMillis = (instant % NANOS_PER_MILLISECOND + NANOS_PER_MILLISECOND) % NANOS_PER_MILLISECOND;
  const date = new Date(Number((instant - subMillis) / NANOS_PER_MILLISECOND));
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTimeSeriesAggregationResult');
  }
  const iso = date.toISOString();
  return subMillis === 0n ? iso : iso.slice(0, -1) + subMillis.toString().padStart(6, '0').replace(/0+$/, '') + 'Z';
}

export function aggregateTimeSeries({ points, kind }: PublishedSeries, request: unknown, bounds: TimeBounds): SeriesPoint[] {
  if (!isRecord(request) || !hasExpectedKeys(request, 'method', 'strategy') || !METHODS.includes(request.method as Method)) {
    throw invalidAggregate();
  }
  const window = parseWindow(request.strategy);
  if (kind === 'string' || kind === 'geo') throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPropertyType');
  const values = points.map(point => {
    if (typeof point.value !== 'number') throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPropertyType');
    return point.value;
  });
  if (!values.length) return [];
  const measure = aggregateValue(request.method as Method, values);
  const instants = points.map(point => timestampNanos(point.time)!);
  const result: SeriesPoint[] = [];
  function emit(start: number, end: number, instant: bigint, time?: string) {
    if ((bounds.start !== undefined && instant < bounds.start) || (bounds.end !== undefined && instant >= bounds.end)) return;
    const value = measure(start, end);
    if (!Number.isFinite(value)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTimeSeriesAggregationResult');
    result.push({ time: time ?? timestampForLabel(instant), value });
  }

  if (window.type === 'periodic') {
    let start = 0;
    let label = periodicLabel(instants[0], window);
    for (let index = 1; index < points.length; index++) {
      const next = periodicLabel(instants[index], window);
      if (next === label) continue;
      emit(start, index, label);
      start = index;
      label = next;
    }
    emit(start, points.length, label);
  } else {
    let start = 0;
    for (let index = 0; index < points.length; index++) {
      const instant = instants[index];
      if (window.type === 'pointsCount') start = Math.max(0, index + 1 - window.count);
      if (window.type === 'duration') {
        const lower = instant - window.nanos;
        while (instants[start] <= lower) start++;
      }
      emit(start, index + 1, instant, points[index].time);
    }
  }
  return result;
}
