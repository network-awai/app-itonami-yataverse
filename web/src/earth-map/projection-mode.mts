// AWAI-4734: Pure projection mode parser for EarthMapView (_GlobeView default).
// Zero DOM, zero node:* imports.

export type EarthMapProjectionMode = 'globe' | '2d';

export const DEFAULT_EARTH_MAP_PROJECTION: EarthMapProjectionMode = 'globe';

function normalizeProjectionToken(raw: string | null | undefined): EarthMapProjectionMode | null {
  if (typeof raw !== 'string') return null;
  const token = raw.trim().toLowerCase();
  if (token === '2d' || token === 'map' || token === 'flat') return '2d';
  if (token === 'globe' || token === '3d' || token === 'globeview') return 'globe';
  return null;
}

function extractQueryString(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const qIdx = trimmed.indexOf('?');
  if (qIdx >= 0) {
    const afterQ = trimmed.slice(qIdx + 1);
    const hIdx = afterQ.indexOf('#');
    return hIdx >= 0 ? afterQ.slice(0, hIdx) : afterQ;
  }
  if (trimmed.includes('=')) {
    const hIdx = trimmed.indexOf('#');
    return hIdx >= 0 ? trimmed.slice(0, hIdx) : trimmed;
  }
  return '';
}

function parseParamsForProjection(query: string): EarthMapProjectionMode | null {
  if (!query) return null;
  const params = new URLSearchParams(query);
  const explicit = normalizeProjectionToken(params.get('projection'));
  if (explicit) return explicit;
  return normalizeProjectionToken(params.get('view'));
}

export function parseEarthMapProjection(searchOrUrl = '', hash = ''): EarthMapProjectionMode {
  const fromSearch = parseParamsForProjection(extractQueryString(searchOrUrl));
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = parseParamsForProjection(hash.slice(qIdx + 1));
      if (fromHash) return fromHash;
    }
  }
  return DEFAULT_EARTH_MAP_PROJECTION;
}
