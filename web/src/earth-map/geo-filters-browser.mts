// AWAI-4717: Pure browser + Node spatial filter utilities mirroring Palantir OSDK
// src/osdk/geo-filters.mts (WGS-84 spherical Earth radius 6,371,008.8 m).
// Zero node:* imports, zero jsts dependency so browser bundles stay lean.

export type PalantirDistanceUnit =
  | 'CENTIMETERS'
  | 'METERS'
  | 'KILOMETERS'
  | 'INCHES'
  | 'FEET'
  | 'YARDS'
  | 'MILES'
  | 'NAUTICAL_MILES';

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

export interface GeoBoundingBox {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

export const EARTH_RADIUS_METERS = 6_371_008.8;

const UNIT_TO_METERS: Readonly<Record<PalantirDistanceUnit, number>> = Object.freeze({
  CENTIMETERS: 0.01,
  METERS: 1,
  KILOMETERS: 1000,
  INCHES: 0.0254,
  FEET: 0.3048,
  YARDS: 0.9144,
  MILES: 1609.344,
  NAUTICAL_MILES: 1852,
});

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function isValidLatLon(point: LatLon | null | undefined): point is LatLon {
  return Boolean(
    point
    && Number.isFinite(point.lat)
    && Number.isFinite(point.lon)
    && Math.abs(point.lat) <= 90
    && Math.abs(point.lon) <= 180,
  );
}

export function normalizeLon(lon: number): number {
  if (!Number.isFinite(lon)) return 0;
  let wrapped = ((lon + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180 && lon > 0) wrapped = 180;
  return wrapped;
}

export function toMeters(value: number, unit: PalantirDistanceUnit): number {
  const factor = UNIT_TO_METERS[unit];
  if (factor === undefined || !Number.isFinite(value) || value < 0) return Number.NaN;
  return value * factor;
}

export function haversineDistanceMeters(a: LatLon, b: LatLon): number {
  if (!isValidLatLon(a) || !isValidLatLon(b)) return Number.NaN;
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(a.lat * DEG_TO_RAD) * Math.cos(b.lat * DEG_TO_RAD) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function matchesWithinBoundingBox(point: LatLon, bbox: GeoBoundingBox): boolean {
  if (!isValidLatLon(point)) return false;
  if (
    !Number.isFinite(bbox.west)
    || !Number.isFinite(bbox.south)
    || !Number.isFinite(bbox.east)
    || !Number.isFinite(bbox.north)
    || bbox.south > bbox.north
    || Math.abs(bbox.south) > 90
    || Math.abs(bbox.north) > 90
    || Math.abs(bbox.west) > 180
    || Math.abs(bbox.east) > 180
  ) {
    return false;
  }
  if (point.lat < bbox.south || point.lat > bbox.north) return false;
  if (bbox.west <= bbox.east) {
    return point.lon >= bbox.west && point.lon <= bbox.east;
  }
  // Antimeridian-crossing envelope (e.g. Pacific view west=120, east=-110).
  return point.lon >= bbox.west || point.lon <= bbox.east;
}

export function matchesWithinDistanceOf(
  point: LatLon,
  center: LatLon,
  distance: number,
  unit: PalantirDistanceUnit,
): boolean {
  if (!isValidLatLon(point) || !isValidLatLon(center)) return false;
  const radiusMeters = toMeters(distance, unit);
  if (!Number.isFinite(radiusMeters) || radiusMeters < 0) return false;
  const actual = haversineDistanceMeters(point, center);
  return Number.isFinite(actual) && actual <= radiusMeters;
}

export function buildGeodesicCirclePolygon(
  center: LatLon,
  radiusMeters: number,
  steps = 64,
): [number, number][] {
  if (!isValidLatLon(center) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) return [];
  const count = Math.max(12, Math.min(256, Math.round(steps)));
  const angular = radiusMeters / EARTH_RADIUS_METERS;
  const lat1 = center.lat * DEG_TO_RAD;
  const lon1 = center.lon * DEG_TO_RAD;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAng = Math.sin(angular);
  const cosAng = Math.cos(angular);
  const ring: [number, number][] = [];
  for (let i = 0; i <= count; i += 1) {
    const bearing = (2 * Math.PI * i) / count;
    const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(bearing))));
    const lon2 = lon1 + Math.atan2(
      Math.sin(bearing) * sinAng * cosLat1,
      cosAng - sinLat1 * Math.sin(lat2),
    );
    ring.push([normalizeLon(lon2 * RAD_TO_DEG), lat2 * RAD_TO_DEG]);
  }
  return ring;
}
