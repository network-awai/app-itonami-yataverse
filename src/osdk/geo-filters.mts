import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import GeoJSONReader from 'jsts/org/locationtech/jts/io/GeoJSONReader.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
import RelateOp from 'jsts/org/locationtech/jts/operation/relate/RelateOp.js';

type Position = [number, number] | [number, number, number];
type GeoJson = { type: string; coordinates: unknown[] };
type Json = Record<string, any>;
type Geometry = ReturnType<GeoJSONReader['read']>;
type GeoFilter = { pointOnly?: boolean; matches: (value: GeoJson) => boolean };

const maxPositions = 8192;
const maxGeoJsonLength = 512 * 1024;
const reader = new GeoJSONReader(new GeometryFactory());
const compiled = new WeakMap<Json, GeoFilter | null>();
const distanceFactors = new Map([
  ['CENTIMETERS', 0.01], ['METERS', 1], ['KILOMETERS', 1000],
  ['INCHES', 0.0254], ['FEET', 0.3048], ['YARDS', 0.9144],
  ['MILES', 1609.344], ['NAUTICAL_MILES', 1852],
]);
const geographicTypes = new Set(['geopoint', 'geohash', 'geoshape']);
const boundingBoxFilters = new Set(['withinBoundingBox', 'intersectsBoundingBox', 'doesNotIntersectBoundingBox']);
const polygonFilters = new Set(['withinPolygon', 'intersectsPolygon', 'doesNotIntersectPolygon']);

export function isGeoProperty(type: string): boolean {
  return geographicTypes.has(type);
}

export function isGeoFilter(type: string): boolean {
  return type === 'withinDistanceOf' || type === 'geoShapeV2' || boundingBoxFilters.has(type) || polygonFilters.has(type);
}

function position(value: unknown): value is Position {
  return Array.isArray(value) && (value.length === 2 || value.length === 3)
    && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180
    && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90
    && (value.length === 2 || Number.isFinite(value[2]));
}

function point(value: unknown): Position | undefined {
  if (!value || typeof value !== 'object' || !('type' in value) || value.type !== 'Point') return undefined;
  const coordinates = (value as GeoJson).coordinates;
  return position(coordinates) ? coordinates : undefined;
}

function storedPoint(value: string): GeoJson | undefined {
  if (value.length > 128) return undefined;
  const pair = value.split(',');
  if (pair.length === 2 && pair.every(item => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(item.trim()))) {
    const coordinates = [Number(pair[1]), Number(pair[0])];
    return position(coordinates) ? { type: 'Point', coordinates } : undefined;
  }
  if (!/^[0123456789bcdefghjkmnpqrstuvwxyz]{1,12}$/i.test(value)) return undefined;
  const alphabet = '0123456789bcdefghjkmnpqrstuvwxyz';
  const westEast = [-180, 180];
  const southNorth = [-90, 90];
  let longitude = true;
  for (const char of value.toLowerCase()) {
    const bits = alphabet.indexOf(char);
    for (let bit = 16; bit; bit >>= 1) {
      const interval = longitude ? westEast : southNorth;
      interval[bits & bit ? 0 : 1] = (interval[0] + interval[1]) / 2;
      longitude = !longitude;
    }
  }
  return { type: 'Point', coordinates: [westEast[0], southNorth[0]] };
}

function geoJson(value: unknown): GeoJson | undefined {
  if (typeof value === 'string') {
    if (value.length > maxGeoJsonLength) return undefined;
    try { value = JSON.parse(value); } catch { return undefined; }
  }
  if (!value || typeof value !== 'object') return undefined;
  const { type, coordinates } = value as GeoJson;
  let remaining = maxPositions;
  function visit(input: unknown): boolean {
    return position(input) && --remaining >= 0;
  }
  function line(input: unknown, closed = false): boolean {
    if (!Array.isArray(input) || input.length < (closed ? 4 : 2) || !input.every(visit)) return false;
    return !closed || (input[0][0] === input.at(-1)[0] && input[0][1] === input.at(-1)[1]);
  }
  function polygon(input: unknown): boolean {
    return Array.isArray(input) && input.length > 0 && input.every(ring => line(ring, true));
  }
  let valid: boolean;
  switch (type) {
    case 'Point': valid = visit(coordinates); break;
    case 'MultiPoint': valid = Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(visit); break;
    case 'LineString': valid = line(coordinates); break;
    case 'MultiLineString': valid = Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(item => line(item)); break;
    case 'Polygon': valid = polygon(coordinates); break;
    case 'MultiPolygon': valid = Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(polygon); break;
    default: valid = false;
  }
  return valid ? { type, coordinates } : undefined;
}

function geometry(value: GeoJson): Geometry | undefined {
  try {
    const result = reader.read(value);
    return IsValidOp.isValid(result) ? result : undefined;
  } catch {
    return undefined;
  }
}

export function geoPropertyValue(type: string, value: unknown): GeoJson | undefined {
  const pointProperty = type === 'geohash' || type === 'geopoint';
  const parsed = (pointProperty && typeof value === 'string' ? storedPoint(value) : undefined) ?? geoJson(value);
  return parsed && (!pointProperty || parsed.type === 'Point') ? parsed : undefined;
}

export function validGeoProperty(type: string, value: unknown): GeoJson | undefined {
  const parsed = geoPropertyValue(type, value);
  return parsed && geometry(parsed) ? parsed : undefined;
}

function rectangle(west: number, south: number, east: number, north: number): GeoJson {
  if (west === east && south === north) return { type: 'Point', coordinates: [west, south] };
  if (west === east || south === north) return { type: 'LineString', coordinates: [[west, south], [east, north]] };
  return { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] };
}

function envelope(value: Json | undefined): GeoJson | undefined {
  const top = point(value?.topLeft);
  const bottom = point(value?.bottomRight);
  if (!top || !bottom) return undefined;
  const [west, north] = top;
  const [east, south] = bottom;
  if (south > north) return undefined;
  if (west <= east) return rectangle(west, south, east, north);
  const left = rectangle(-180, south, east, north);
  const right = rectangle(west, south, 180, north);
  if (left.type === 'Polygon' && right.type === 'Polygon') {
    return { type: 'MultiPolygon', coordinates: [left.coordinates, right.coordinates] };
  }
  if (south === north && left.type === 'LineString' && right.type === 'LineString') {
    return { type: 'MultiLineString', coordinates: [left.coordinates, right.coordinates] };
  }
  // The duplicate antimeridian edge is represented by the nondegenerate side.
  if (west === 180) return left;
  if (east === -180) return right;
  return undefined;
}

function distanceMeters([lon, lat]: Position, [refLon, refLat]: Position): number {
  const radians = Math.PI / 180;
  const deltaLat = (lat - refLat) * radians;
  const deltaLon = (lon - refLon) * radians;
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat * radians) * Math.cos(refLat * radians) * Math.sin(deltaLon / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function buildGeoFilter(filter: Json): GeoFilter | undefined {
  if (filter.type === 'withinDistanceOf') {
    const center = point(filter.value?.center);
    const distance = filter.value?.distance;
    const factor = distanceFactors.get(distance?.unit);
    if (!center || factor === undefined || !Number.isFinite(distance?.value) || distance.value < 0) return undefined;
    const meters = distance.value * factor;
    if (!Number.isFinite(meters)) return undefined;
    return { pointOnly: true, matches: value => {
      const coordinates = point(value);
      return coordinates !== undefined && distanceMeters(coordinates, center) <= meters;
    } };
  }

  let shape: GeoJson | undefined;
  let mode: string;
  if (filter.type === 'geoShapeV2') {
    const spec = filter.geometry;
    shape = spec?.type === 'envelope' ? envelope(spec) : spec?.type === 'geoJson' && typeof spec.geoJson === 'string'
      ? geoJson(spec.geoJson) : undefined;
    mode = filter.spatialFilterMode;
  } else {
    shape = boundingBoxFilters.has(filter.type) ? envelope(filter.value)
      : polygonFilters.has(filter.type) && filter.value?.type === 'Polygon' ? geoJson(filter.value) : undefined;
    mode = filter.type.startsWith('within') ? 'WITHIN' : filter.type.startsWith('doesNot') ? 'DISJOINT' : 'INTERSECTS';
  }
  const area = shape && geometry(shape);
  if (!area || !['WITHIN', 'CONTAINS', 'INTERSECTS', 'DISJOINT'].includes(mode)) return undefined;
  return {
    matches(value) {
      const actual = geometry(value);
      if (!actual) return false;
      if (mode === 'WITHIN') return RelateOp.covers(area, actual);
      if (mode === 'CONTAINS') return RelateOp.covers(actual, area);
      const intersects = RelateOp.intersects(area, actual);
      return mode === 'DISJOINT' ? !intersects : intersects;
    },
  };
}

export function compileGeoFilter(filter: Json): GeoFilter | undefined {
  if (!compiled.has(filter)) compiled.set(filter, buildGeoFilter(filter) ?? null);
  return compiled.get(filter) ?? undefined;
}
