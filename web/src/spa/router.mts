// AWAI-4649: pure SPA router for the unified Yataverse shell. Parses and
// formats routes in both history (web) and hash (Tauri) modes. No DOM access
// in the pure functions so node --test can round-trip every route.
import { isPositionMapRid } from '../../../ontology/position-map/position-map.mts';
import type { YataverseRoutingMode } from './platform-adapter.mts';

export type YataverseSpaRouteId = 'earth-map' | 'observatory' | 'position-map' | 'workbench' | 'drive';

export interface YataverseSpaRoute {
  readonly id: YataverseSpaRouteId;
  readonly path: string;
  readonly search: string;
  readonly rid?: string;
}

export const SPA_ROUTES: readonly { id: YataverseSpaRouteId; label: string; path: string }[] = Object.freeze([
  { id: 'earth-map', label: 'Earth Map', path: '/ontology/map' },
  { id: 'observatory', label: 'Observatory', path: '/ontology/viewer' },
  { id: 'position-map', label: 'Position Map', path: '/ontology/position-map' },
  { id: 'workbench', label: 'Workbench', path: '/ontology/workbench' },
  { id: 'drive', label: 'Drive & Private', path: '/drive' },
]);

export const SPA_DEFAULT_ROUTE_WEB: YataverseSpaRouteId = 'earth-map';
export const SPA_DEFAULT_ROUTE_TAURI: YataverseSpaRouteId = 'drive';

function normalizePath(raw: string): string {
  let path = raw.trim();
  if (!path.startsWith('/')) path = '/' + path;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path;
}

export function parseSpaRoute(input: string, mode: YataverseRoutingMode, isTauri = false): YataverseSpaRoute {
  let raw = input;
  if (mode === 'hash') {
    const hashIndex = raw.indexOf('#');
    raw = hashIndex >= 0 ? raw.slice(hashIndex + 1) : raw;
    if (!raw.startsWith('/')) {
      try {
        const parsed = new URL(raw, 'https://yataverse.com');
        raw = parsed.pathname + parsed.search;
      } catch { raw = '/' + raw; }
    }
  } else {
    try {
      const parsed = new URL(raw, 'https://yataverse.com');
      raw = parsed.pathname + parsed.search;
    } catch { /* keep raw path */ }
  }
  const qIndex = raw.indexOf('?');
  const pathOnly = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const search = qIndex >= 0 ? raw.slice(qIndex) : '';
  const path = normalizePath(pathOnly || '/');
  const fallback: YataverseSpaRouteId = isTauri ? SPA_DEFAULT_ROUTE_TAURI : SPA_DEFAULT_ROUTE_WEB;
  if (path === '/app' || path === '/' || path === '/ontology' || path === '/ontology/') {
    const target = SPA_ROUTES.find((r) => r.id === fallback)!;
    return { id: fallback, path: target.path, search };
  }
  if (path === '/ontology/map' || path === '/map') return { id: 'earth-map', path: '/ontology/map', search };
  if (path === '/ontology/viewer') return { id: 'observatory', path, search };
  if (path === '/ontology/workbench') return { id: 'workbench', path, search };
  if (path === '/drive') return { id: 'drive', path, search };
  if (path === '/ontology/position-map') return { id: 'position-map', path, search };
  if (path.startsWith('/ontology/position-map/')) {
    const rest = path.slice('/ontology/position-map/'.length);
    let rid = rest;
    try { rid = decodeURIComponent(rest); } catch { rid = rest; }
    if (isPositionMapRid(rid)) return { id: 'position-map', path, search, rid };
    return { id: 'position-map', path: '/ontology/position-map', search };
  }
  const target = SPA_ROUTES.find((r) => r.id === fallback)!;
  return { id: fallback, path: target.path, search };
}

export function formatSpaRoute(route: string | YataverseSpaRoute, mode: YataverseRoutingMode): string {
  const value = typeof route === 'string' ? parseSpaRoute(route, mode) : route;
  const full = value.path + value.search;
  return mode === 'hash' ? '#' + full : full;
}

export function routeForTab(id: YataverseSpaRouteId): string {
  const found = SPA_ROUTES.find((r) => r.id === id);
  return found ? found.path : '/ontology/map';
}

export function parseHashOrPath(urlLike: string, mode: YataverseRoutingMode): YataverseSpaRoute {
  return parseSpaRoute(urlLike, mode, mode === 'hash');
}
