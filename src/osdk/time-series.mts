export const TIME_SERIES_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/timeseries\/([^/]+)\/(firstPoint|lastPoint|streamPoints|latestValue|streamValues)$/;

export const GEOTEMPORAL_SERIES_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/geotemporalSeries\/([^/]+)\/(loadEntries)$/;

export function matchSeriesRoute(path: string) {
  return TIME_SERIES_ROUTE.exec(path) ?? GEOTEMPORAL_SERIES_ROUTE.exec(path);
}

export type SeriesKind = 'numeric' | 'string' | 'sensor' | 'geo';
export type SeriesValue = number | string | { type: 'Point'; coordinates: number[] };
export type SeriesPoint = { time: string; value: SeriesValue; properties?: Record<string, unknown> };
export type PublishedSeries = { id: string; kind: SeriesKind; integrationRid?: string; points: SeriesPoint[] };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isSeriesId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
}

export function isTimeSeriesProperty(type: string): boolean {
  return ['numericTimeseries', 'stringTimeseries', 'sensorTimeseries', 'geotimeSeriesReference'].includes(type);
}

export function timeSeriesMetadataType<T extends { type: string }>(dataType: T) {
  switch (dataType.type) {
    case 'numericTimeseries': return { type: 'timeseries', itemType: { type: 'double' } };
    case 'stringTimeseries': return { type: 'timeseries', itemType: { type: 'string' } };
    case 'sensorTimeseries': return { type: 'timeseries', itemType: { type: 'numericOrNonNumeric' } };
    default: return dataType;
  }
}

export function geotimeReference(value: unknown) {
  if (!isRecord(value) || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'geotimeSeriesId')
      || !Object.hasOwn(value, 'geotimeSeriesIntegrationRid')) return undefined;
  const { geotimeSeriesId, geotimeSeriesIntegrationRid } = value;
  if (!isSeriesId(geotimeSeriesId) || !isSeriesId(geotimeSeriesIntegrationRid)) return undefined;
  return { geotimeSeriesId, geotimeSeriesIntegrationRid };
}

export function seriesForProperty(type: string, value: unknown, series: ReadonlyMap<string, PublishedSeries> | undefined) {
  if (type === 'geotimeSeriesReference') {
    const ref = geotimeReference(value);
    if (!ref) return undefined;
    const found = series?.get(ref.geotimeSeriesId);
    return found?.kind === 'geo' && found.integrationRid === ref.geotimeSeriesIntegrationRid ? found : undefined;
  }
  const found = isSeriesId(value) ? series?.get(value) : undefined;
  if (type === 'numericTimeseries' && found?.kind === 'numeric') return found;
  if (type === 'stringTimeseries' && found?.kind === 'string') return found;
  if (type === 'sensorTimeseries' && found && found.kind !== 'geo') return found;
  return undefined;
}

export function isSeriesValue(kind: SeriesKind, value: unknown): value is SeriesValue {
  if (kind === 'numeric') return typeof value === 'number' && Number.isFinite(value);
  if (kind === 'string') return typeof value === 'string';
  if (kind === 'sensor') return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
  if (!isRecord(value) || Object.keys(value).length !== 2 || value.type !== 'Point' || !Array.isArray(value.coordinates)) return false;
  const coordinates = value.coordinates;
  return (coordinates.length === 2 || coordinates.length === 3) && Array.from(coordinates).every(Number.isFinite)
    && Math.abs(coordinates[0]) <= 180 && Math.abs(coordinates[1]) <= 90;
}

export const NANOS_PER_MILLISECOND = 1_000_000n;

/** Validate an ISO timestamp and retain fractional precision for ordering and range queries. */
export function timestampNanos(value: unknown): bigint | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match) return undefined;
  const [, day, time, fraction = '', offset] = match;
  const calendarDay = Date.parse(day);
  if (!Number.isFinite(calendarDay) || new Date(calendarDay).toISOString().slice(0, 10) !== day) return undefined;
  return BigInt(Date.parse(`${day}T${time}${offset}`)) * NANOS_PER_MILLISECOND + BigInt(fraction.padEnd(9, '0'));
}
