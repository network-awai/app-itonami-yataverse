// AWAI-4717 + AWAI-4734 + AWAI-4749: Yataverse Earth-Map-First & Cosmic-Scale Hierarchical Twin
// (L0 Earth → L4 Cosmos). Scale-gated lazy LOD ensures L1–L4 perform ZERO L0 Natural Earth /ipfs
// fetch or airport/route triangulation, and L0 performs ZERO L1–L4 orbit/galaxy/cosmos compute.
// Uses deck.gl 9.4.2 (_GlobeView 3D Globe default on L0, MapView 2D toggle, OrbitView on L1–L4).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ComponentType, ReactElement } from 'react';
import { getBasemapLayer } from '../../../ontology/geo-basemap/basemap-manifest.mts';
import {
  COSMIC_REFERENCE_FRAMES,
  COSMIC_SCALES,
  evaluateCosmicScaleFrame,
  parseCosmicScaleParam,
  parseCosmicTimeParam,
  type CosmicScaleId,
} from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { isWebGlAvailable } from '../atg/observatory.js';
import { jewelColorForSite } from '../atg/theme.mjs';
import { useSpaShell } from '../spa/shell-context.js';
import type { YataversePlatformAdapter } from '../spa/platform-adapter.mjs';
import type { YataverseSpaRouteId } from '../spa/router.mjs';
import {
  EARTH_MAP_SQL_PRESETS,
  getUnanchoredConceptualDomains,
  materializeGeoDatasets,
  type GeoAirportRow,
  type GeoDomainAnchorRow,
  type GeoRouteRow,
} from '../sql-worker/geo-datasets.mts';
import { loadVerifiedBasemapLayer, type LoadedBasemapLayer } from './basemap-loader.mts';
import {
  CosmicScaleScene,
  listCosmicSelectableObjects,
  type SelectedCosmicObject,
} from './CosmicScaleScene.js';
import {
  buildGeodesicCirclePolygon,
  matchesWithinBoundingBox,
  matchesWithinDistanceOf,
  normalizeLon,
  type GeoBoundingBox,
} from './geo-filters-browser.mts';
import { renderEarthMapSvgString } from './svg-fallback.mts';
import {
  DEFAULT_EARTH_MAP_PROJECTION,
  parseEarthMapProjection,
  type EarthMapProjectionMode,
} from './projection-mode.mts';
import { TimelineBar } from './TimelineBar.js';
import { evaluateVertexScenario, type VertexToggleId } from './vertex-scenario.mts';

type MapPresetId = 'global-aviation-anchors' | 'japan-corridors' | 'domain-anchors' | 'all-airports';
type SpatialFilterMode = 'all' | 'viewport' | 'radius';
type GlobeViewState = {
  longitude: number;
  latitude: number;
  zoom: number;
  transitionDuration?: number;
  transitionInterpolator?: unknown;
};

type SelectedEarthObject =
  | { kind: 'airport'; id: string; data: GeoAirportRow }
  | { kind: 'domain'; id: string; data: GeoDomainAnchorRow }
  | { kind: 'route'; id: string; data: GeoRouteRow }
  | {
      kind: 'country';
      id: string;
      data: {
        iso: string;
        name: string;
        continent: string;
        wikidataId: string;
        popEst: number | null;
        airportCount: number;
        lat: number;
        lon: number;
      };
    };

type DeckLayersMap = Record<string, new (props: Record<string, unknown>) => unknown>;
type DeckCoreMap = Record<string, unknown>;

type BasemapLoadState =
  | { status: 'idle'; layer: null; error: null; featureCount: 0 }
  | { status: 'loading'; layer: null; error: null; featureCount: 0 }
  | { status: 'ready'; layer: LoadedBasemapLayer; error: null; featureCount: number }
  | { status: 'error'; layer: null; error: string; featureCount: 0 };

const EMPTY_AIRPORTS: readonly GeoAirportRow[] = [];
const EMPTY_ROUTES: readonly GeoRouteRow[] = [];
const EMPTY_ANCHORS: readonly GeoDomainAnchorRow[] = [];

type SqlTelemetry = {
  elapsedMs: number;
  rowCount: number;
  bytesFetched: number;
  serverSqlCalls: 0;
};

type SqlResultState = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  telemetry: SqlTelemetry | null;
  error: string | null;
  busy: boolean;
};

const PRIORITY_HUB_IDENTS = new Set([
  'RJTT', 'RJAA', 'RJBB', 'RJCC', 'RJFF', 'ROAH',
  'WSSS', 'VHHH', 'RKSI', 'RCTP', 'YSSY', 'OMDB',
  'EGLL', 'EDDF', 'LFPG', 'LSGG', 'KJFK', 'KIAD', 'KSFO',
]);

const QUICK_FOCUS_ITEMS = [
  { value: 'airport:RJTT', label: 'HND · Tokyo Haneda (RJTT)' },
  { value: 'airport:RJAA', label: 'NRT · Tokyo Narita (RJAA)' },
  { value: 'airport:RJBB', label: 'KIX · Kansai (RJBB)' },
  { value: 'airport:RJFF', label: 'FUK · Fukuoka (RJFF)' },
  { value: 'airport:WSSS', label: 'SIN · Singapore Changi (WSSS)' },
  { value: 'airport:EGLL', label: 'LHR · London Heathrow (EGLL)' },
  { value: 'airport:KJFK', label: 'JFK · New York (KJFK)' },
  { value: 'domain:corporate', label: 'Domain · Corporate (Tokyo)' },
  { value: 'domain:medical', label: 'Domain · Medical (Geneva)' },
  { value: 'domain:wikipedia-hyakka', label: 'Domain · Hyakka (San Francisco)' },
  { value: 'domain:crypto-sanctions', label: 'Domain · Crypto & Sanctions (DC)' },
  { value: 'domain:geospatial', label: 'Domain · Geospatial (London)' },
] as const;

const COUNTRIES_META = getBasemapLayer('ne_50m_admin_0_countries')!;
const ROADS_META = getBasemapLayer('ne_10m_roads')!;

// Split globe ocean into a 12×6 quad grid so _GlobeView never clips or earcut-inverts polar rings.
const GLOBE_OCEAN_TILES: Array<{ polygon: [number, number][] }> = (() => {
  const tiles: Array<{ polygon: [number, number][] }> = [];
  const lonStep = 30;
  const latStep = 30;
  for (let lon = -180; lon < 180; lon += lonStep) {
    for (let lat = -90; lat < 90; lat += latStep) {
      const lat0 = Math.max(-89.9, lat);
      const lat1 = Math.min(89.9, lat + latStep);
      const lon1 = lon + lonStep;
      tiles.push({
        polygon: [
          [lon, lat0],
          [lon1, lat0],
          [lon1, lat1],
          [lon, lat1],
          [lon, lat0],
        ],
      });
    }
  }
  return tiles;
})();

const GRATICULE_PATHS: Array<{ path: [number, number][] }> = (() => {
  const lines: Array<{ path: [number, number][] }> = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const path: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 5) path.push([lon, lat]);
    lines.push({ path });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const path: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) path.push([lon, lat]);
    lines.push({ path });
  }
  return lines;
})();

function countryIsoFromProps(props: Record<string, unknown>): string {
  const a2 = typeof props.ISO_A2 === 'string' ? props.ISO_A2 : '';
  if (a2 && a2 !== '-99') return a2;
  const a2Eh = typeof props.ISO_A2_EH === 'string' ? props.ISO_A2_EH : '';
  if (a2Eh && a2Eh !== '-99') return a2Eh;
  const fips = typeof props.FIPS_10 === 'string' ? props.FIPS_10 : '';
  return fips && fips !== '-99' ? fips : 'ZZ';
}

function approxViewportBbox(
  vs: { longitude: number; latitude: number; zoom: number },
  size: { w: number; h: number },
): GeoBoundingBox {
  const worldPx = 512 * Math.pow(2, Math.max(0, vs.zoom));
  const lonSpan = Math.min(359.8, (size.w / worldPx) * 360);
  const latSpan = Math.min(179.6, (size.h / worldPx) * 200);
  const west = normalizeLon(vs.longitude - lonSpan / 2);
  const east = normalizeLon(vs.longitude + lonSpan / 2);
  const south = Math.max(-90, vs.latitude - latSpan / 2);
  const north = Math.min(90, vs.latitude + latSpan / 2);
  return { west, south, east, north };
}

function selectedCoords(sel: SelectedEarthObject | null): { lat: number; lon: number } | null {
  if (!sel) return null;
  if (sel.kind === 'route') return { lat: sel.data.origin_lat, lon: sel.data.origin_lon };
  return { lat: sel.data.lat, lon: sel.data.lon };
}

export interface EarthMapViewProps {
  readonly adapter?: YataversePlatformAdapter;
  readonly onNavigateSpa?: (routeId: YataverseSpaRouteId) => void;
}

export function EarthMapView(props: EarthMapViewProps): ReactElement {
  const shell = useSpaShell();
  const theme = shell.theme;
  const isNight = theme === 'night';
  const apiBaseUrl = props.adapter?.apiBaseUrl ?? '';

  const [activeScale, setActiveScale] = useState<CosmicScaleId>(() =>
    typeof window !== 'undefined'
      ? parseCosmicScaleParam(window.location.search, window.location.hash)
      : 'earth',
  );
  const [anchorEpochMs, setAnchorEpochMs] = useState<number>(() => Math.floor(Date.now() / 1000) * 1000);
  const [epochMs, setEpochMs] = useState<number>(() => {
    const base = Math.floor(Date.now() / 1000) * 1000;
    return typeof window !== 'undefined'
      ? parseCosmicTimeParam(window.location.search, base, window.location.hash)
      : base;
  });
  const [playing, setPlaying] = useState(false);
  const [playbackRateSecPerSec, setPlaybackRateSecPerSec] = useState<number>(() => {
    const initScale = typeof window !== 'undefined'
      ? parseCosmicScaleParam(window.location.search, window.location.hash)
      : 'earth';
    return COSMIC_REFERENCE_FRAMES[initScale].defaultPlaybackRateSecPerSec;
  });
  const [showDayNight, setShowDayNight] = useState(true);
  const [showCorridorPhase, setShowCorridorPhase] = useState(true);
  const [selectedCosmic, setSelectedCosmic] = useState<SelectedCosmicObject | null>(null);
  const [cosmicResetNonce, setCosmicResetNonce] = useState(0);

  const isEarthScale = activeScale === 'earth';
  const ledgerObservedAt = useMemo(() => new Date(anchorEpochMs).toISOString(), [anchorEpochMs]);

  // Strict scale-gated L0 data materialization: ZERO airport/route work when viewing L1–L4.
  const geoData = useMemo(() => (isEarthScale ? materializeGeoDatasets() : null), [isEarthScale]);
  const unanchoredDomains = useMemo(() => (isEarthScale ? getUnanchoredConceptualDomains() : []), [isEarthScale]);
  const airportsList = geoData?.geo_airports ?? EMPTY_AIRPORTS;
  const routesList = geoData?.geo_routes ?? EMPTY_ROUTES;
  const domainAnchorsList = geoData?.geo_domain_anchors ?? EMPTY_ANCHORS;

  const airportsByIdent = useMemo(
    () => (isEarthScale ? new Map(airportsList.map((a) => [a.ident, a] as const)) : new Map<string, GeoAirportRow>()),
    [isEarthScale, airportsList],
  );
  const routesByAirport = useMemo(() => {
    const map = new Map<string, GeoRouteRow[]>();
    if (!isEarthScale) return map;
    for (const r of routesList) {
      const a = map.get(r.origin_ident) ?? [];
      a.push(r);
      map.set(r.origin_ident, a);
      const b = map.get(r.dest_ident) ?? [];
      b.push(r);
      map.set(r.dest_ident, b);
    }
    return map;
  }, [isEarthScale, routesList]);
  const airportCountByIso = useMemo(() => {
    const counts = new Map<string, number>();
    if (!isEarthScale) return counts;
    for (const a of airportsList) {
      counts.set(a.iso, (counts.get(a.iso) ?? 0) + 1);
    }
    return counts;
  }, [isEarthScale, airportsList]);

  // Evaluate STRICTLY the single active cosmic scale (4 inactive scales skipped!).
  const evalEpochMs = isEarthScale ? Math.floor(epochMs / 1000) * 1000 : epochMs;
  const cosmicFrame = useMemo(
    () => evaluateCosmicScaleFrame(activeScale, evalEpochMs, { ledgerObservedAt }),
    [activeScale, evalEpochMs, ledgerObservedAt],
  );
  const cosmicSelectables = useMemo(
    () => (isEarthScale ? [] : listCosmicSelectableObjects(cosmicFrame)),
    [isEarthScale, cosmicFrame],
  );

  const [preset, setPreset] = useState<MapPresetId>('global-aviation-anchors');
  const [projection, setProjection] = useState<EarthMapProjectionMode>(() =>
    typeof window !== 'undefined'
      ? parseEarthMapProjection(window.location.search, window.location.hash)
      : DEFAULT_EARTH_MAP_PROJECTION,
  );
  const [spatialFilter, setSpatialFilter] = useState<SpatialFilterMode>('all');
  const [layersOpen, setLayersOpen] = useState(false);
  const [showCountries, setShowCountries] = useState(true);
  const [showGraticule, setShowGraticule] = useState(true);
  const [showAirports, setShowAirports] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [showDomainAnchors, setShowDomainAnchors] = useState(true);
  const [showRoads, setShowRoads] = useState(false);

  const [selected, setSelected] = useState<SelectedEarthObject | null>(null);
  const [vertexOpen, setVertexOpen] = useState(false);
  const [vertexToggles, setVertexToggles] = useState<VertexToggleId[]>([]);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [sqlText, setSqlText] = useState<string>(EARTH_MAP_SQL_PRESETS[0]!.sql);
  const [sqlState, setSqlState] = useState<SqlResultState>({
    columns: [],
    rows: [],
    telemetry: null,
    error: null,
    busy: false,
  });

  const [countriesState, setCountriesState] = useState<BasemapLoadState>(() => ({
    status: (typeof window !== 'undefined' ? parseCosmicScaleParam(window.location.search, window.location.hash) : 'earth') === 'earth'
      ? 'loading'
      : 'idle',
    layer: null,
    error: null,
    featureCount: 0,
  }));
  const [roadsState, setRoadsState] = useState<BasemapLoadState>({
    status: 'idle',
    layer: null,
    error: null,
    featureCount: 0,
  });

  const [webGlFailed, setWebGlFailed] = useState(false);
  const [DeckGLComponent, setDeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [layersModule, setLayersModule] = useState<DeckLayersMap | null>(null);
  const [coreModule, setCoreModule] = useState<DeckCoreMap | null>(null);

  const [mapViewState, setMapViewState] = useState({ longitude: 118, latitude: 24, zoom: 1.95, pitch: 0, bearing: 0 });
  const [globeViewState, setGlobeViewState] = useState<GlobeViewState>({ longitude: 132, latitude: 24, zoom: 1.85 });
  const [canvasSize, setCanvasSize] = useState({ w: 1440, h: 858 });

  const hostRef = useRef<HTMLDivElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);

  const activeViewState = projection === 'globe' ? globeViewState : mapViewState;
  const webGlOk = !webGlFailed && (typeof document === 'undefined' || isWebGlAvailable());

  // Keep projection, scale, and time synced with browser back/forward or hash changes.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onNav = () => {
      setProjection(parseEarthMapProjection(window.location.search, window.location.hash));
      const nextScale = parseCosmicScaleParam(window.location.search, window.location.hash);
      setActiveScale(nextScale);
      setPlaybackRateSecPerSec(COSMIC_REFERENCE_FRAMES[nextScale].defaultPlaybackRateSecPerSec);
      const nextTime = parseCosmicTimeParam(window.location.search, anchorEpochMs, window.location.hash);
      setEpochMs(nextTime);
    };
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    return () => {
      window.removeEventListener('popstate', onNav);
      window.removeEventListener('hashchange', onNav);
    };
  }, [anchorEpochMs]);

  // Unified throttled timeline playback (~15 fps).
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (ts: number) => {
      const dtMs = ts - lastTs;
      if (dtMs >= 66) {
        lastTs = ts;
        const deltaMs = (dtMs / 1000) * playbackRateSecPerSec * 1000;
        setEpochMs((prev) => prev + deltaMs);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, playbackRateSecPerSec]);

  const switchScale = useCallback((nextScale: CosmicScaleId) => {
    setActiveScale(nextScale);
    setPlaybackRateSecPerSec(COSMIC_REFERENCE_FRAMES[nextScale].defaultPlaybackRateSecPerSec);
    setSelected(null);
    setSelectedCosmic(null);
    setVertexOpen(false);
    setLayersOpen(false);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (nextScale === 'earth') url.searchParams.delete('scale');
        else url.searchParams.set('scale', nextScale);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch { /* ignore history errors */ }
    }
  }, []);

  // Observe container dimensions for viewport bbox calculation.
  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setCanvasSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load deck.gl chunks lazily (already bundled in SPA; dynamic import keeps startup clean).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [reactMod, layersMod, coreMod] = await Promise.all([
          import('@deck.gl/react'),
          import('@deck.gl/layers'),
          import('@deck.gl/core'),
        ]);
        if (cancelled) return;
        setDeckGLComponent(() => (reactMod as unknown as { DeckGL: ComponentType<Record<string, unknown>> }).DeckGL);
        setLayersModule(layersMod as unknown as DeckLayersMap);
        setCoreModule(coreMod as unknown as DeckCoreMap);
      } catch {
        if (!cancelled) setWebGlFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // STRICTLY load and SHA-256 verify Natural Earth 1:50m ONLY when activeScale === 'earth'.
  // Direct loads of ?scale=earth-moon|solar-system|milky-way|cosmos perform ZERO /ipfs basemap fetch.
  useEffect(() => {
    if (!isEarthScale || countriesState.status === 'ready') return;
    let cancelled = false;
    setCountriesState((prev) => (prev.status === 'loading' ? prev : { status: 'loading', layer: null, error: null, featureCount: 0 }));
    void loadVerifiedBasemapLayer('ne_50m_admin_0_countries', { baseUrl: apiBaseUrl })
      .then((layer) => {
        if (!cancelled) setCountriesState({ status: 'ready', layer, error: null, featureCount: layer.featureCount });
      })
      .catch((err) => {
        if (!cancelled) {
          setCountriesState({
            status: 'error',
            layer: null,
            error: err instanceof Error ? err.message : String(err),
            featureCount: 0,
          });
        }
      });
    return () => { cancelled = true; };
  }, [isEarthScale, countriesState.status, apiBaseUrl]);

  // Load Natural Earth 1:10m roads strictly on demand when on L0 Earth and toggled on.
  useEffect(() => {
    if (!isEarthScale || !showRoads || roadsState.status === 'ready') return;
    let cancelled = false;
    setRoadsState((prev) => (prev.status === 'loading' ? prev : { status: 'loading', layer: null, error: null, featureCount: 0 }));
    void loadVerifiedBasemapLayer('ne_10m_roads', { baseUrl: apiBaseUrl })
      .then((layer) => {
        if (!cancelled) setRoadsState({ status: 'ready', layer, error: null, featureCount: layer.featureCount });
      })
      .catch((err) => {
        if (!cancelled) {
          setRoadsState({
            status: 'error',
            layer: null,
            error: err instanceof Error ? err.message : String(err),
            featureCount: 0,
          });
        }
      });
    return () => { cancelled = true; };
  }, [isEarthScale, showRoads, roadsState.status, apiBaseUrl]);

  // Keyboard shortcuts: Cmd/Ctrl+J toggles SQL drawer, Escape closes top popover/drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setSqlOpen((prev) => {
          const next = !prev;
          if (next) setLayersOpen(false);
          return next;
        });
      } else if (e.key === 'Escape') {
        if (layersOpen) setLayersOpen(false);
        else if (sqlOpen) setSqlOpen(false);
        else if (vertexOpen) setVertexOpen(false);
        else if (selectedCosmic) setSelectedCosmic(null);
        else setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layersOpen, sqlOpen, vertexOpen, selectedCosmic]);

  // Spawn self-hosted client SQL Web Worker with mount-geo (0 network calls, 0 server SQL).
  const runClientSql = useCallback((sql: string) => {
    if (typeof Worker === 'undefined') {
      setSqlState((s) => ({ ...s, error: 'Web Worker unavailable in this environment', busy: false }));
      return;
    }
    const ensureWorker = (): Worker => {
      if (workerRef.current) return workerRef.current;
      const w = new Worker('/ontology/viewer/sql-worker.js', { type: 'module' });
      workerRef.current = w;
      w.addEventListener('message', (event: MessageEvent) => {
        const msg = event.data as Record<string, unknown>;
        if (msg.type === 'result') {
          const t = (msg.telemetry ?? {}) as Record<string, unknown>;
          setSqlState({
            columns: Array.isArray(msg.columns) ? (msg.columns as string[]) : [],
            rows: Array.isArray(msg.rows) ? (msg.rows as Array<Record<string, unknown>>) : [],
            telemetry: {
              elapsedMs: Number(t.elapsedMs ?? 0),
              rowCount: Number(msg.rowCount ?? 0),
              bytesFetched: Number(t.bytesFetched ?? 0),
              serverSqlCalls: 0,
            },
            error: null,
            busy: false,
          });
        } else if (msg.type === 'error') {
          setSqlState((s) => ({
            ...s,
            error: String(msg.detail ?? msg.code ?? 'SQL error'),
            busy: false,
          }));
        }
      });
      w.postMessage({ type: 'mount-geo' });
      return w;
    };
    const w = ensureWorker();
    const seq = ++seqRef.current;
    setSqlState((s) => ({ ...s, busy: true, error: null }));
    w.postMessage({ type: 'query', seq, sql });
  }, []);

  useEffect(() => {
    if (sqlOpen && sqlState.rows.length === 0 && !sqlState.busy && !sqlState.error) {
      runClientSql(sqlText);
    }
  }, [sqlOpen, sqlState.rows.length, sqlState.busy, sqlState.error, sqlText, runClientSql]);

  useEffect(() => {
    return () => {
      try { workerRef.current?.terminate(); } catch { /* ignore */ }
      workerRef.current = null;
    };
  }, []);

  const buildGlobeTransition = useCallback((): Pick<GlobeViewState, 'transitionDuration' | 'transitionInterpolator'> => {
    const LinearInterpolator = coreModule?.LinearInterpolator as
      | (new (opts?: string[] | Record<string, unknown>) => unknown)
      | undefined;
    if (!LinearInterpolator) return {};
    return {
      transitionDuration: 450,
      transitionInterpolator: new LinearInterpolator(['longitude', 'latitude', 'zoom']),
    };
  }, [coreModule]);

  const focusPreset = useCallback((nextPreset: MapPresetId) => {
    setPreset(nextPreset);
    if (nextPreset === 'japan-corridors') {
      setShowAirports(true);
      setShowRoutes(true);
      setShowDomainAnchors(false);
      setMapViewState({ longitude: 136.5, latitude: 35.6, zoom: 4.5, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 136.5, latitude: 35.6, zoom: 3.1, ...buildGlobeTransition() });
    } else if (nextPreset === 'domain-anchors') {
      setShowAirports(false);
      setShowRoutes(false);
      setShowDomainAnchors(true);
      setMapViewState({ longitude: 32, latitude: 30, zoom: 1.55, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 45, latitude: 30, zoom: 1.25, ...buildGlobeTransition() });
    } else if (nextPreset === 'all-airports') {
      setShowAirports(true);
      setShowRoutes(false);
      setShowDomainAnchors(true);
      setMapViewState({ longitude: 12, latitude: 20, zoom: 1.35, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 20, latitude: 20, zoom: 1.15, ...buildGlobeTransition() });
    } else {
      setShowAirports(true);
      setShowRoutes(true);
      setShowDomainAnchors(true);
      setMapViewState({ longitude: 118, latitude: 24, zoom: 1.95, pitch: 0, bearing: 0 });
      setGlobeViewState({ longitude: 132, latitude: 24, zoom: 1.85, ...buildGlobeTransition() });
    }
  }, [buildGlobeTransition]);

  const focusObjectByKey = useCallback((key: string) => {
    if (!key) return;
    const colon = key.indexOf(':');
    if (colon < 0) return;
    const kind = key.slice(0, colon);
    const id = key.slice(colon + 1);
    setSelectedCosmic(null);
    if (kind === 'airport') {
      const a = airportsByIdent.get(id);
      if (!a) return;
      setSelected({ kind: 'airport', id: a.ident, data: a });
      setMapViewState((s) => ({ ...s, longitude: a.lon, latitude: a.lat, zoom: Math.max(s.zoom, 3.2) }));
      setGlobeViewState((s) => ({ longitude: a.lon, latitude: a.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'domain') {
      const d = domainAnchorsList.find((x) => x.domain_id === id);
      if (!d) return;
      setSelected({ kind: 'domain', id: d.domain_id, data: d });
      setMapViewState((s) => ({ ...s, longitude: d.lon, latitude: d.lat, zoom: Math.max(s.zoom, 2.6) }));
      setGlobeViewState((s) => ({ longitude: d.lon, latitude: d.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'route') {
      const r = routesList.find((x) => x.route_id === id);
      if (!r) return;
      setSelected({ kind: 'route', id: r.route_id, data: r });
      const dLon = normalizeLon(r.dest_lon - r.origin_lon);
      const midLon = normalizeLon(r.origin_lon + dLon / 2);
      const midLat = (r.origin_lat + r.dest_lat) / 2;
      setMapViewState((s) => ({ ...s, longitude: midLon, latitude: midLat }));
      setGlobeViewState((s) => ({ longitude: midLon, latitude: midLat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    } else if (kind === 'country') {
      const countryAirports = airportsList
        .filter((a) => a.iso === id)
        .sort((a, b) => b.route_degree - a.route_degree);
      const hub = countryAirports[0];
      if (!hub) return;
      const feature = countriesState.status === 'ready'
        ? countriesState.layer.geojson.features.find((f) => countryIsoFromProps(f.properties ?? {}) === id)
        : undefined;
      const props = feature?.properties ?? {};
      setSelected({
        kind: 'country',
        id,
        data: {
          iso: id,
          name: String(props.NAME_EN ?? props.NAME ?? props.ADMIN ?? hub.country_name),
          continent: String(props.CONTINENT ?? '—'),
          wikidataId: String(props.WIKIDATAID ?? '—'),
          popEst: typeof props.POP_EST === 'number' ? props.POP_EST : null,
          airportCount: airportCountByIso.get(id) ?? countryAirports.length,
          lon: hub.lon,
          lat: hub.lat,
        },
      });
      setMapViewState((s) => ({ ...s, longitude: hub.lon, latitude: hub.lat, zoom: Math.max(s.zoom, 2.8) }));
      setGlobeViewState((s) => ({ longitude: hub.lon, latitude: hub.lat, zoom: Math.max(s.zoom, 1.85), ...buildGlobeTransition() }));
    }
  }, [airportsByIdent, airportCountByIso, buildGlobeTransition, countriesState, airportsList, domainAnchorsList, routesList]);

  const radiusCenter = selectedCoords(selected) ?? { lat: 35.549678, lon: 139.786958 };
  const viewportBbox = useMemo(
    () => approxViewportBbox(activeViewState, canvasSize),
    [activeViewState, canvasSize],
  );

  const passesSpatialFilter = useCallback((lat: number, lon: number): boolean => {
    if (spatialFilter === 'viewport') return matchesWithinBoundingBox({ lat, lon }, viewportBbox);
    if (spatialFilter === 'radius') return matchesWithinDistanceOf({ lat, lon }, radiusCenter, 1500, 'KILOMETERS');
    return true;
  }, [spatialFilter, viewportBbox, radiusCenter]);

  const filteredAirports = useMemo(() => {
    if (!isEarthScale) return [];
    const base = preset === 'japan-corridors'
      ? airportsList.filter((a) => a.iso === 'JP' || a.route_degree > 0)
      : preset === 'all-airports'
        ? airportsList
        : airportsList.filter((a) => a.route_degree > 0 || a.airport_type === 'large_airport');
    return base.filter((a) => passesSpatialFilter(a.lat, a.lon));
  }, [isEarthScale, airportsList, preset, passesSpatialFilter]);

  const filteredRoutes = useMemo(() => {
    if (!isEarthScale) return [];
    const base = preset === 'japan-corridors'
      ? routesList.filter((r) => r.route_kind === 'domestic-jp' || r.route_kind === 'international-jp')
      : routesList;
    if (spatialFilter === 'all') return base;
    return base.filter((r) => (
      passesSpatialFilter(r.origin_lat, r.origin_lon)
      || passesSpatialFilter(r.dest_lat, r.dest_lon)
    ));
  }, [isEarthScale, routesList, preset, spatialFilter, passesSpatialFilter]);

  const filteredAnchors = useMemo(
    () => (isEarthScale ? domainAnchorsList.filter((d) => passesSpatialFilter(d.lat, d.lon)) : []),
    [isEarthScale, domainAnchorsList, passesSpatialFilter],
  );

  const scenario = useMemo(() => {
    if (!isEarthScale) return null;
    return evaluateVertexScenario({
      anchorKind: selected?.kind ?? 'airport',
      anchorId: selected?.id ?? 'RJTT',
      toggles: vertexToggles,
      airports: airportsList,
      routes: routesList,
      domainAnchors: domainAnchorsList,
    });
  }, [isEarthScale, selected, vertexToggles, airportsList, routesList, domainAnchorsList]);

  const impactedRouteSet = useMemo(() => new Set(scenario?.impactedRouteIds ?? []), [scenario]);
  const impactedAirportSet = useMemo(() => new Set(scenario?.impactedAirportIdents ?? []), [scenario]);

  const toggleVertexFlag = useCallback((flag: VertexToggleId) => {
    setVertexToggles((prev) => (prev.includes(flag) ? prev.filter((x) => x !== flag) : [...prev, flag]));
  }, []);

  // Curated zoom-aware non-overlapping labels (avoids piling labels in Tokyo).
  const mapLabels = useMemo(() => {
    if (!isEarthScale) return [];
    const zoom = activeViewState.zoom;
    const minSpacingDeg = zoom >= 5 ? 1.0 : zoom >= 3.5 ? 3.5 : zoom >= 2.2 ? 9.5 : 16;
    const placed: Array<{ lon: number; lat: number }> = [];
    const items: Array<{ id: string; text: string; lon: number; lat: number; kind: 'hub' | 'domain' | 'selected' | 'celestial' }> = [];
    const tryPlace = (id: string, text: string, lon: number, lat: number, kind: 'hub' | 'domain' | 'selected' | 'celestial', force = false) => {
      if (!force && placed.some((p) => Math.abs(p.lon - lon) < minSpacingDeg && Math.abs(p.lat - lat) < minSpacingDeg * 0.6)) {
        return;
      }
      placed.push({ lon, lat });
      items.push({ id, text, lon, lat, kind });
    };

    if (showDayNight && cosmicFrame.data.kind === 'earth') {
      tryPlace('cel:sun', '☉ Sun', cosmicFrame.data.subsolar.lon, cosmicFrame.data.subsolar.lat, 'celestial', true);
      tryPlace('cel:moon', '☾ ' + cosmicFrame.data.sublunar.phaseLabel, cosmicFrame.data.sublunar.lon, cosmicFrame.data.sublunar.lat, 'celestial', true);
    }

    if (selected && selected.kind !== 'route') {
      const label = selected.kind === 'airport'
        ? (selected.data.iata ?? selected.data.ident)
        : selected.kind === 'domain'
          ? selected.data.domain_id
          : selected.data.iso;
      tryPlace('sel:' + selected.id, label, selected.data.lon, selected.data.lat, 'selected', true);
    }

    if (showAirports) {
      for (const a of filteredAirports) {
        if (!PRIORITY_HUB_IDENTS.has(a.ident)) continue;
        tryPlace('ap:' + a.ident, a.iata ?? a.ident, a.lon, a.lat, 'hub');
      }
    }
    if (showDomainAnchors) {
      for (const d of filteredAnchors) {
        tryPlace('dm:' + d.domain_id, d.domain_id, d.lon, d.lat, 'domain');
      }
    }
    return items;
  }, [isEarthScale, activeViewState.zoom, showDayNight, cosmicFrame, filteredAirports, filteredAnchors, selected, showAirports, showDomainAnchors]);

  const deckLayers = useMemo(() => {
    if (!isEarthScale || !DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const SolidPolygonLayer = L.SolidPolygonLayer;
    const PathLayer = L.PathLayer;
    const GeoJsonLayer = L.GeoJsonLayer;
    const PolygonLayer = L.PolygonLayer;
    const ArcLayer = L.ArcLayer;
    const ScatterplotLayer = L.ScatterplotLayer;
    const TextLayer = L.TextLayer;
    const built: unknown[] = [];

    // 1. Ocean sphere tiles in 3D Globe view so continents sit cleanly on a visible globe.
    if (projection === 'globe' && SolidPolygonLayer) {
      built.push(new SolidPolygonLayer({
        id: 'earth-globe-ocean',
        data: GLOBE_OCEAN_TILES,
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: isNight ? [13, 21, 38, 255] : [224, 221, 210, 255],
        pickable: false,
        updateTriggers: { getFillColor: [isNight] },
      }));
    }

    // 2. 30° Graticule
    if (showGraticule && PathLayer) {
      built.push(new PathLayer({
        id: 'earth-graticule',
        data: GRATICULE_PATHS,
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: isNight ? [42, 52, 74, 150] : [214, 208, 194, 190],
        getWidth: 1,
        widthUnits: 'pixels',
        pickable: false,
      }));
    }

    // 3. Self-hosted Natural Earth 1:50m Admin 0 Countries (/ipfs two-pin verified)
    if (showCountries && countriesState.status === 'ready' && GeoJsonLayer) {
      built.push(new GeoJsonLayer({
        id: 'earth-ne-50m-countries',
        data: countriesState.layer.geojson,
        filled: true,
        stroked: true,
        pickable: true,
        autoHighlight: true,
        highlightColor: isNight ? [54, 72, 108, 220] : [214, 204, 186, 220],
        getFillColor: isNight ? [26, 34, 50, 255] : projection === 'globe' ? [246, 243, 236, 255] : [234, 228, 216, 255],
        getLineColor: isNight ? [68, 82, 110, 240] : projection === 'globe' ? [150, 143, 130, 245] : [173, 165, 150, 235],
        lineWidthUnits: 'pixels',
        getLineWidth: 0.9,
        lineWidthMinPixels: 0.7,
        onClick: (info: { object?: { properties?: Record<string, unknown> }; coordinate?: [number, number] }) => {
          const props = info.object?.properties;
          if (!props) return;
          const iso = countryIsoFromProps(props);
          const name = String(props.NAME_EN ?? props.NAME ?? props.ADMIN ?? iso);
          const coord = info.coordinate ?? [Number(props.LABEL_X ?? 0), Number(props.LABEL_Y ?? 0)];
          setSelected({
            kind: 'country',
            id: iso,
            data: {
              iso,
              name,
              continent: String(props.CONTINENT ?? '—'),
              wikidataId: String(props.WIKIDATAID ?? '—'),
              popEst: typeof props.POP_EST === 'number' ? props.POP_EST : null,
              airportCount: airportCountByIso.get(iso) ?? 0,
              lon: Number.isFinite(coord[0]) ? coord[0]! : 0,
              lat: Number.isFinite(coord[1]) ? coord[1]! : 0,
            },
          });
        },
        updateTriggers: { getFillColor: [isNight, projection], getLineColor: [isNight, projection] },
      }));
    }

    // 4. Optional on-demand Natural Earth 1:10m Roads (/ipfs two-pin verified)
    if (showRoads && roadsState.status === 'ready' && GeoJsonLayer) {
      built.push(new GeoJsonLayer({
        id: 'earth-ne-10m-roads',
        data: roadsState.layer.geojson,
        filled: false,
        stroked: true,
        pickable: false,
        getLineColor: isNight ? [120, 130, 154, 110] : [156, 146, 130, 130],
        lineWidthUnits: 'pixels',
        getLineWidth: 0.7,
      }));
    }

    // 4b. Archival Day/Night Terminator wash + hairline + Sun/Moon subpoints (60s quantized cache)
    if (showDayNight && cosmicFrame.data.kind === 'earth') {
      const earthData = cosmicFrame.data;
      if (projection === 'globe' && SolidPolygonLayer) {
        built.push(new SolidPolygonLayer({
          id: 'earth-night-terminator-patches',
          data: earthData.nightHemispherePatches,
          getPolygon: (d: { polygon: ReadonlyArray<[number, number]> }) =>
            d.polygon.map(([lon, lat]) => [lon, lat, 22_000]),
          getFillColor: isNight ? [4, 7, 16, 138] : [32, 42, 72, 62],
          parameters: { depthWriteEnabled: false },
          pickable: false,
          updateTriggers: { getFillColor: [isNight] },
        }));
      } else if (projection === '2d' && PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'earth-night-terminator-2d',
          data: [{ polygon: earthData.nightHemispherePolygon.geometry.coordinates[0] }],
          getPolygon: (d: { polygon: ReadonlyArray<[number, number]> }) => d.polygon,
          filled: true,
          stroked: false,
          getFillColor: isNight ? [4, 7, 16, 128] : [32, 42, 72, 56],
          pickable: false,
          updateTriggers: { getFillColor: [isNight] },
        }));
      }
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'earth-terminator-line',
          data: [{
            path: projection === 'globe'
              ? earthData.terminatorLine.map(([lon, lat]) => [lon, lat, 28_000])
              : earthData.terminatorLine,
          }],
          getPath: (d: { path: ReadonlyArray<number[]> }) => d.path,
          getColor: isNight ? [148, 163, 184, 175] : [64, 76, 102, 135],
          getWidth: 1.35,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        const subpoints = [
          {
            id: 'subsolar',
            lon: earthData.subsolar.lon,
            lat: earthData.subsolar.lat,
            color: isNight ? [253, 224, 71, 245] : [217, 119, 6, 245],
            halo: isNight ? [251, 191, 36, 70] : [217, 119, 6, 55],
          },
          {
            id: 'sublunar',
            lon: earthData.sublunar.lon,
            lat: earthData.sublunar.lat,
            color: isNight ? [226, 232, 240, 240] : [71, 85, 105, 235],
            halo: isNight ? [203, 213, 225, 58] : [71, 85, 105, 42],
          },
        ];
        built.push(new ScatterplotLayer({
          id: 'earth-subpoints-halo',
          data: subpoints,
          getPosition: (p: { lon: number; lat: number }) =>
            projection === 'globe' ? [p.lon, p.lat, 35_000] : [p.lon, p.lat],
          radiusUnits: 'pixels',
          getRadius: 14,
          getFillColor: (p: { halo: [number, number, number, number] }) => p.halo,
          pickable: false,
        }));
        built.push(new ScatterplotLayer({
          id: 'earth-subpoints',
          data: subpoints,
          getPosition: (p: { lon: number; lat: number }) =>
            projection === 'globe' ? [p.lon, p.lat, 35_000] : [p.lon, p.lat],
          radiusUnits: 'pixels',
          getRadius: 6.5,
          getFillColor: (p: { color: [number, number, number, number] }) => p.color,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          getLineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 245],
          pickable: true,
          onClick: (info: { object?: { id: string } }) => {
            if (!info.object) return;
            const isSun = info.object.id === 'subsolar';
            setSelected(null);
            setSelectedCosmic({
              id: info.object.id,
              name: isSun ? 'Subsolar Point (☉ Sun)' : `Sublunar Point (☾ ${earthData.sublunar.phaseLabel})`,
              objectType: isSun ? 'SubsolarPoint' : 'SublunarPoint',
              rid: `ri.ontology.yataverse.cosmic.earth.${info.object.id}`,
              frameId: 'ITRF-WGS84',
              scale: 'earth',
              epistemicStatus: 'analytical-kepler',
              coordinatesLabel: isSun
                ? `${earthData.subsolar.lat.toFixed(2)}°, ${earthData.subsolar.lon.toFixed(2)}°`
                : `${earthData.sublunar.lat.toFixed(2)}°, ${earthData.sublunar.lon.toFixed(2)}°`,
              metrics: isSun
                ? [
                    ['Declination', `${earthData.subsolar.declinationDeg.toFixed(2)}°`],
                    ['Right Ascension', `${earthData.subsolar.rightAscensionDeg.toFixed(2)}°`],
                    ['GMST', `${earthData.gmstDeg.toFixed(2)}°`],
                    ['Terminator Bucket', `${earthData.terminatorBucket} (60s quantized)`],
                  ]
                : [
                    ['Lunar Distance', `${Math.round(earthData.sublunar.distanceKm).toLocaleString('en-US')} km`],
                    ['Phase', `${earthData.sublunar.phaseLabel} (${earthData.sublunar.illuminationPct.toFixed(1)}%)`],
                    ['Lunar Age', `${earthData.sublunar.lunarAgeDays.toFixed(2)} d`],
                    ['Tidal Index', `${earthData.sublunar.tidalAlignmentIndex.toFixed(3)} (1=spring)`],
                  ],
              note: isSun
                ? 'Analytical NOAA solar zenith subpoint driving the 60s quantized terminator.'
                : 'Analytical ELP2000 lunar subpoint and spring/neap tidal alignment index.',
              provenance: 'ontology/cosmic-frame/cosmic-ephemeris.mts (analytical-kepler)',
              childScale: null,
              parentScale: 'earth-moon',
            });
          },
        }));
      }
    }

    // 5. Palantir withinDistanceOf 1500 km geodesic radius ring
    if (spatialFilter === 'radius' && PolygonLayer) {
      const ring = buildGeodesicCirclePolygon(radiusCenter, 1_500_000, 64);
      if (ring.length > 0) {
        built.push(new PolygonLayer({
          id: 'earth-radius-ring',
          data: [{ polygon: ring }],
          getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
          filled: true,
          stroked: true,
          getFillColor: isNight ? [249, 115, 22, 26] : [185, 56, 21, 20],
          getLineColor: isNight ? [249, 115, 22, 210] : [185, 56, 21, 210],
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          pickable: false,
        }));
      }
    }

    // 6. Aviation Corridors (great-circle arcs; impacted arcs glow vermilion)
    if (showRoutes && ArcLayer) {
      built.push(new ArcLayer({
        id: 'earth-routes-arcs',
        data: filteredRoutes,
        greatCircle: true,
        numSegments: 48,
        getHeight: projection === 'globe' ? 0.25 : 0.35,
        getSourcePosition: (r: GeoRouteRow) => [r.origin_lon, r.origin_lat],
        getTargetPosition: (r: GeoRouteRow) => [r.dest_lon, r.dest_lat],
        getSourceColor: (r: GeoRouteRow) => {
          if (impactedRouteSet.has(r.route_id)) return isNight ? [251, 146, 60, 245] : [185, 56, 21, 235];
          if (selected?.kind === 'route' && selected.id === r.route_id) return [185, 56, 21, 245];
          return isNight ? [96, 165, 250, 95] : [29, 78, 216, 115];
        },
        getTargetColor: (r: GeoRouteRow) => {
          if (impactedRouteSet.has(r.route_id)) return isNight ? [245, 158, 11, 245] : [217, 119, 6, 235];
          if (selected?.kind === 'route' && selected.id === r.route_id) return [185, 56, 21, 245];
          return isNight ? [45, 212, 191, 95] : [15, 118, 110, 120];
        },
        getWidth: (r: GeoRouteRow) => {
          if (impactedRouteSet.has(r.route_id)) return 2.8;
          if (selected?.kind === 'route' && selected.id === r.route_id) return 3.2;
          return r.carrier_count >= 3 ? 1.55 : 0.95;
        },
        widthUnits: 'pixels',
        pickable: true,
        onClick: (info: { object?: GeoRouteRow }) => {
          if (info.object) setSelected({ kind: 'route', id: info.object.route_id, data: info.object });
        },
        updateTriggers: {
          getSourceColor: [isNight, impactedRouteSet, selected?.id],
          getTargetColor: [isNight, impactedRouteSet, selected?.id],
          getWidth: [impactedRouteSet, selected?.id],
        },
      }));
    }

    // 7. Airports (real kuko.json coordinates)
    if (showAirports && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-airports',
        data: filteredAirports,
        getPosition: (a: GeoAirportRow) => [a.lon, a.lat],
        radiusUnits: 'pixels',
        getRadius: (a: GeoAirportRow) => {
          if (selected?.kind === 'airport' && selected.id === a.ident) return 8.2;
          if (impactedAirportSet.has(a.ident)) return 6.2;
          if (a.route_degree >= 15) return 5.5;
          if (a.route_degree >= 4) return 4.0;
          return 2.6;
        },
        getFillColor: (a: GeoAirportRow) => {
          if (selected?.kind === 'airport' && selected.id === a.ident) return isNight ? [249, 115, 22, 255] : [185, 56, 21, 255];
          if (impactedAirportSet.has(a.ident)) return isNight ? [251, 146, 60, 245] : [185, 56, 21, 235];
          if (a.route_degree >= 12) return isNight ? [249, 115, 22, 240] : [185, 56, 21, 235];
          return isNight ? [96, 165, 250, 215] : [29, 78, 216, 220];
        },
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.1,
        getLineColor: isNight ? [11, 14, 22, 230] : [247, 245, 240, 240],
        pickable: true,
        onClick: (info: { object?: GeoAirportRow }) => {
          if (!info.object) return;
          setSelected({ kind: 'airport', id: info.object.ident, data: info.object });
          if (projection === 'globe') {
            setGlobeViewState((s) => ({
              longitude: info.object!.lon,
              latitude: info.object!.lat,
              zoom: s.zoom,
              ...buildGlobeTransition(),
            }));
          }
        },
        updateTriggers: {
          getRadius: [selected?.id, impactedAirportSet],
          getFillColor: [isNight, selected?.id, impactedAirportSet],
        },
      }));
    }

    // 7b. Analytical corridor temporal phase markers (NOT live ADS-B positions)
    if (showRoutes && showCorridorPhase && filteredRoutes.length > 0 && ScatterplotLayer) {
      const phaseCycle = (((epochMs / (6 * 3_600_000)) % 1) + 1) % 1;
      const topCorridors = filteredRoutes.slice(0, 12).map((r, idx) => {
        const u = (phaseCycle + idx / 12) % 1;
        const dLon = normalizeLon(r.dest_lon - r.origin_lon);
        return {
          route_id: r.route_id,
          label: `${r.origin_iata} → ${r.dest_iata}`,
          lon: normalizeLon(r.origin_lon + dLon * u),
          lat: r.origin_lat + (r.dest_lat - r.origin_lat) * u,
        };
      });
      built.push(new ScatterplotLayer({
        id: 'earth-corridor-phase',
        data: topCorridors,
        getPosition: (p: { lon: number; lat: number }) => [p.lon, p.lat],
        radiusUnits: 'pixels',
        getRadius: 3.4,
        getFillColor: isNight ? [251, 191, 36, 235] : [185, 56, 21, 225],
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1,
        getLineColor: isNight ? [11, 14, 22, 220] : [247, 245, 240, 230],
        pickable: true,
      }));
    }

    // 8. Verified Catalog Domain Anchors (jewel aura + inner crisp dot)
    if (showDomainAnchors && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-domain-anchors-halo',
        data: filteredAnchors,
        getPosition: (d: GeoDomainAnchorRow) => [d.lon, d.lat],
        radiusUnits: 'pixels',
        getRadius: 12,
        getFillColor: (d: GeoDomainAnchorRow) => {
          const c = jewelColorForSite({ id: d.domain_id }, theme).rgb;
          return [c[0], c[1], c[2], 46];
        },
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.2,
        getLineColor: (d: GeoDomainAnchorRow) => {
          const c = jewelColorForSite({ id: d.domain_id }, theme).rgb;
          return [c[0], c[1], c[2], 190];
        },
        pickable: false,
        updateTriggers: { getFillColor: [theme], getLineColor: [theme] },
      }));
      built.push(new ScatterplotLayer({
        id: 'earth-domain-anchors-core',
        data: filteredAnchors,
        getPosition: (d: GeoDomainAnchorRow) => [d.lon, d.lat],
        radiusUnits: 'pixels',
        getRadius: 5.5,
        getFillColor: (d: GeoDomainAnchorRow) => jewelColorForSite({ id: d.domain_id }, theme).rgb,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.4,
        getLineColor: isNight ? [11, 14, 22, 240] : [247, 245, 240, 250],
        pickable: true,
        onClick: (info: { object?: GeoDomainAnchorRow }) => {
          if (!info.object) return;
          setSelected({ kind: 'domain', id: info.object.domain_id, data: info.object });
          if (projection === 'globe') {
            setGlobeViewState((s) => ({
              longitude: info.object!.lon,
              latitude: info.object!.lat,
              zoom: s.zoom,
              ...buildGlobeTransition(),
            }));
          }
        },
        updateTriggers: { getFillColor: [theme] },
      }));
    }

    // 9. Selection halo ring
    const selPt = selectedCoords(selected);
    if (selPt && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'earth-selection-ring',
        data: [{ lon: selPt.lon, lat: selPt.lat }],
        getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
        radiusUnits: 'pixels',
        getRadius: 15,
        filled: false,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        getLineColor: isNight ? [249, 115, 22, 245] : [185, 56, 21, 245],
        pickable: false,
      }));
    }

    // 10. Crisp non-overlapping priority labels
    if (TextLayer && mapLabels.length > 0) {
      built.push(new TextLayer({
        id: 'earth-labels',
        data: mapLabels,
        characterSet: 'auto',
        getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
        getText: (d: { text: string }) => d.text,
        getSize: (d: { kind: string }) => (d.kind === 'selected' ? 13 : d.kind === 'celestial' ? 11 : 10.5),
        getColor: (d: { kind: string; id: string }) => {
          if (d.kind === 'selected') return isNight ? [253, 186, 116, 255] : [185, 56, 21, 255];
          if (d.id === 'cel:sun') return isNight ? [253, 224, 71, 250] : [180, 83, 9, 250];
          if (d.id === 'cel:moon') return isNight ? [226, 232, 240, 245] : [51, 65, 85, 245];
          return isNight ? [236, 240, 246, 240] : [22, 22, 20, 235];
        },
        getPixelOffset: [0, -14],
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontWeight: 600,
        outlineWidth: 3.5,
        outlineColor: isNight ? [11, 14, 22, 235] : [247, 245, 240, 235],
        pickable: false,
        updateTriggers: { getColor: [isNight] },
      }));
    }

    return built;
  }, [
    isEarthScale,
    DeckGLComponent,
    layersModule,
    projection,
    isNight,
    theme,
    showGraticule,
    showCountries,
    showRoads,
    showDayNight,
    showCorridorPhase,
    showAirports,
    showRoutes,
    showDomainAnchors,
    countriesState,
    roadsState,
    cosmicFrame,
    epochMs,
    spatialFilter,
    radiusCenter,
    filteredRoutes,
    filteredAirports,
    filteredAnchors,
    impactedRouteSet,
    impactedAirportSet,
    selected,
    mapLabels,
    airportCountByIso,
    buildGlobeTransition,
  ]);

  const deckViews = useMemo(() => {
    if (!coreModule) return undefined;
    const MapView = coreModule.MapView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    const GlobeView = coreModule._GlobeView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    if (projection === 'globe' && GlobeView) return [new GlobeView({ id: 'globe', resolution: 10 })];
    if (MapView) return [new MapView({ id: 'map', repeat: true })];
    return undefined;
  }, [coreModule, projection]);

  const headerControls = isEarthScale ? (
    <>
      <select
        aria-label="Earth Map preset"
        data-testid="earth-preset-select"
        value={preset}
        onChange={(e) => focusPreset(e.target.value as MapPresetId)}
      >
        <option value="global-aviation-anchors">Global Aviation &amp; Anchors</option>
        <option value="japan-corridors">Japan Corridors</option>
        <option value="domain-anchors">Catalog Domain Anchors</option>
        <option value="all-airports">All Airports</option>
      </select>
      <select
        aria-label="Focus object"
        data-testid="earth-focus-select"
        defaultValue=""
        onChange={(e) => {
          focusObjectByKey(e.target.value);
          e.target.value = '';
        }}
      >
        <option value="">Focus hub / domain…</option>
        {QUICK_FOCUS_ITEMS.map((item) => (
          <option key={item.value} value={item.value}>{item.label}</option>
        ))}
      </select>
      <span className="atg-plane-status" data-testid="execution-plane-badge">
        <i className="atg-plane-dot" aria-hidden="true" />
        CLIENT SQL · 0 server calls
      </span>
    </>
  ) : (
    <>
      <select
        aria-label="Focus cosmic object"
        data-testid="cosmic-focus-select"
        defaultValue=""
        onChange={(e) => {
          const id = e.target.value;
          const found = cosmicSelectables.find((o) => o.id === id);
          if (found) setSelectedCosmic(found);
          e.target.value = '';
        }}
      >
        <option value="">{'Inspect ' + cosmicFrame.frame.shortLabel + ' object…'}</option>
        {cosmicSelectables.map((item) => (
          <option key={item.id} value={item.id}>{item.name}</option>
        ))}
      </select>
      <span className="atg-plane-status" data-testid="execution-plane-badge">
        <i className="atg-plane-dot" aria-hidden="true" />
        CLIENT SQL · 0 server calls
      </span>
    </>
  );

  // Build Object View link lists (outbound + inbound).
  const objectLinks = useMemo(() => {
    if (!isEarthScale || !selected) return { outbound: [] as Array<{ label: string; key: string }>, inbound: [] as Array<{ label: string; key: string }> };
    if (selected.kind === 'airport') {
      const incident = routesByAirport.get(selected.data.ident) ?? [];
      const outbound = incident.slice(0, 8).map((r) => {
        const peer = r.origin_ident === selected.data.ident ? r.dest_ident : r.origin_ident;
        const peerIata = r.origin_ident === selected.data.ident ? r.dest_iata : r.origin_iata;
        return { label: peerIata + ' (' + Math.round(r.distance_km) + ' km)', key: 'airport:' + peer };
      });
      const inbound = domainAnchorsList
        .filter((d) => d.hub_ident === selected.data.ident || (selected.data.iso === 'JP' && d.iso === 'JP'))
        .slice(0, 6)
        .map((d) => ({ label: d.domain_id, key: 'domain:' + d.domain_id }));
      return { outbound, inbound };
    }
    if (selected.kind === 'domain') {
      const outbound = selected.data.hub_ident
        ? [{ label: selected.data.hub_ident, key: 'airport:' + selected.data.hub_ident }]
        : [];
      const inbound = domainAnchorsList
        .filter((d) => d.domain_id !== selected.data.domain_id && d.iso === selected.data.iso)
        .slice(0, 6)
        .map((d) => ({ label: d.domain_id, key: 'domain:' + d.domain_id }));
      return { outbound, inbound };
    }
    if (selected.kind === 'route') {
      return {
        outbound: [
          { label: selected.data.origin_iata + ' · ' + selected.data.origin_name, key: 'airport:' + selected.data.origin_ident },
          { label: selected.data.dest_iata + ' · ' + selected.data.dest_name, key: 'airport:' + selected.data.dest_ident },
        ],
        inbound: [{ label: 'aviation domain', key: 'domain:aviation' }],
      };
    }
    const localAirports = airportsList
      .filter((a) => a.iso === selected.data.iso)
      .slice(0, 8)
      .map((a) => ({ label: a.iata ?? a.ident, key: 'airport:' + a.ident }));
    const localDomains = domainAnchorsList
      .filter((d) => d.iso === selected.data.iso)
      .map((d) => ({ label: d.domain_id, key: 'domain:' + d.domain_id }));
    return { outbound: localAirports, inbound: localDomains };
  }, [isEarthScale, selected, routesByAirport, airportsList, domainAnchorsList]);

  const objectView = selectedCosmic ? (
    <aside className="yv-earth-object-drawer" data-testid="earth-object-view" aria-label="Object View">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">{selectedCosmic.objectType}</span>
        <button type="button" className="atg-icon-close" aria-label="Close Object View" onClick={() => setSelectedCosmic(null)}>×</button>
      </div>
      <h2>{selectedCosmic.name}</h2>
      <p className="yv-earth-rid">{selectedCosmic.rid}</p>
      <table className="yv-earth-infobox">
        <tbody>
          <tr><th>Frame</th><td>{selectedCosmic.frameId}</td></tr>
          <tr><th>Coordinates</th><td>{selectedCosmic.coordinatesLabel}</td></tr>
          <tr><th>Epistemic</th><td><span className="yv-epistemic-badge">{selectedCosmic.epistemicStatus}</span></td></tr>
          <tr><th>t_phys</th><td>{cosmicFrame.formattedTime}</td></tr>
          <tr><th>t_ledger</th><td>{ledgerObservedAt.slice(0, 19) + 'Z'}</td></tr>
          {selectedCosmic.metrics.map(([k, v]) => (
            <tr key={k}><th>{k}</th><td>{v}</td></tr>
          ))}
          <tr><th>Provenance</th><td>{selectedCosmic.provenance}</td></tr>
        </tbody>
      </table>
      <p className="yv-earth-pop-note">{selectedCosmic.note}</p>
      <div className="yv-earth-action-grid">
        {selectedCosmic.childScale ? (
          <button
            type="button"
            className="yv-earth-action-btn yv-earth-action-primary"
            data-testid="cosmic-zoom-in-btn"
            onClick={() => switchScale(selectedCosmic.childScale!)}
          >
            {'Zoom In → ' + COSMIC_REFERENCE_FRAMES[selectedCosmic.childScale].label}
          </button>
        ) : null}
        {selectedCosmic.parentScale ? (
          <button
            type="button"
            className="yv-earth-action-btn"
            data-testid="cosmic-zoom-out-btn"
            onClick={() => switchScale(selectedCosmic.parentScale!)}
          >
            {'Zoom Out → ' + COSMIC_REFERENCE_FRAMES[selectedCosmic.parentScale].label}
          </button>
        ) : null}
        <button
          type="button"
          className="yv-earth-action-btn"
          data-testid="cosmic-return-earth-btn"
          onClick={() => {
            setProjection('globe');
            switchScale('earth');
          }}
        >
          Return to Earth 3D
        </button>
      </div>
    </aside>
  ) : selected ? (
    <aside className="yv-earth-object-drawer" data-testid="earth-object-view" aria-label="Object View">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">
          {selected.kind === 'airport'
            ? 'Airport'
            : selected.kind === 'route'
              ? 'AviationCorridor'
              : selected.kind === 'domain'
                ? 'DomainAnchor'
                : 'Country'}
        </span>
        <button type="button" className="atg-icon-close" aria-label="Close Object View" onClick={() => setSelected(null)}>×</button>
      </div>
      <h2>
        {selected.kind === 'airport'
          ? selected.data.name
          : selected.kind === 'route'
            ? selected.data.origin_iata + ' ↔ ' + selected.data.dest_iata
            : selected.kind === 'domain'
              ? selected.data.display_name
              : selected.data.name}
      </h2>
      <p className="yv-earth-rid">
        {'ri.ontology.yataverse.' + selected.kind + '.' + selected.id}
      </p>
      <table className="yv-earth-infobox">
        <tbody>
          {selected.kind === 'airport' ? (
            <>
              <tr><th>IATA / ICAO</th><td>{(selected.data.iata ?? '—') + ' / ' + (selected.data.icao ?? '—')}</td></tr>
              <tr><th>Location</th><td>{selected.data.city ? selected.data.city + ', ' + selected.data.country_name : selected.data.country_name}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Type</th><td>{selected.data.airport_type}</td></tr>
              <tr><th>Corridors</th><td>{selected.data.route_degree}</td></tr>
              <tr><th>Provenance</th><td>ontology/koku-sekai/kuko.json</td></tr>
            </>
          ) : selected.kind === 'route' ? (
            <>
              <tr><th>Origin</th><td>{selected.data.origin_iata + ' (' + selected.data.origin_ident + ')'}</td></tr>
              <tr><th>Destination</th><td>{selected.data.dest_iata + ' (' + selected.data.dest_ident + ')'}</td></tr>
              <tr><th>Great Circle</th><td>{selected.data.distance_km.toFixed(1) + ' km'}</td></tr>
              <tr><th>Carriers</th><td>{selected.data.carrier_count + ' (' + selected.data.carriers + ')'}</td></tr>
              <tr><th>Kind</th><td>{selected.data.route_kind}</td></tr>
              <tr><th>Provenance</th><td>ontology/koku-sekai/koro-jp.json</td></tr>
            </>
          ) : selected.kind === 'domain' ? (
            <>
              <tr><th>Anchor</th><td>{selected.data.anchor_label}</td></tr>
              <tr><th>Anchor Kind</th><td>{selected.data.anchor_kind}</td></tr>
              <tr><th>WGS-84</th><td>{selected.data.lat.toFixed(4) + ', ' + selected.data.lon.toFixed(4)}</td></tr>
              <tr><th>Queryability</th><td>{selected.data.queryability}</td></tr>
              <tr><th>Entities</th><td>{selected.data.entity_count !== null ? selected.data.entity_count.toLocaleString('en-US') : 'unmeasured'}</td></tr>
              <tr><th>Source Ref</th><td>{selected.data.source_ref}</td></tr>
            </>
          ) : (
            <>
              <tr><th>ISO</th><td>{selected.data.iso}</td></tr>
              <tr><th>Continent</th><td>{selected.data.continent}</td></tr>
              <tr><th>Wikidata</th><td>{selected.data.wikidataId}</td></tr>
              <tr><th>Pop. Est.</th><td>{selected.data.popEst !== null ? selected.data.popEst.toLocaleString('en-US') : '—'}</td></tr>
              <tr><th>Airports</th><td>{selected.data.airportCount}</td></tr>
              <tr><th>Basemap</th><td>{'/ipfs/' + COUNTRIES_META.cid.slice(0, 14) + '… ✓'}</td></tr>
            </>
          )}
          <tr><th>t_phys</th><td>{cosmicFrame.formattedTime}</td></tr>
          <tr><th>validInterval</th><td>{ledgerObservedAt.slice(0, 10) + ' / open'}</td></tr>
          <tr><th>geotimeSeries</th><td>analytical-phase (no live ADS-B)</td></tr>
        </tbody>
      </table>

      {objectLinks.outbound.length > 0 ? (
        <>
          <p className="yv-earth-sec-title">Outbound [[Links]]</p>
          <div className="yv-earth-link-chips">
            {objectLinks.outbound.map((link) => (
              <button key={link.key + link.label} type="button" className="yv-earth-link-chip" onClick={() => focusObjectByKey(link.key)}>
                {'[[' + link.label + ']]'}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {objectLinks.inbound.length > 0 ? (
        <>
          <p className="yv-earth-sec-title">What Links Here</p>
          <div className="yv-earth-link-chips">
            {objectLinks.inbound.map((link) => (
              <button key={link.key + link.label} type="button" className="yv-earth-link-chip" onClick={() => focusObjectByKey(link.key)}>
                {'[[' + link.label + ']]'}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className="yv-earth-action-grid">
        <button
          type="button"
          className="yv-earth-action-btn yv-earth-action-primary"
          data-testid="object-open-vertex"
          onClick={() => {
            setVertexOpen(true);
            setSqlOpen(false);
          }}
        >
          Open Vertex (What-if)
        </button>
        <button
          type="button"
          className="yv-earth-action-btn"
          data-testid="object-filter-radius"
          onClick={() => setSpatialFilter((prev) => (prev === 'radius' ? 'all' : 'radius'))}
        >
          {spatialFilter === 'radius' ? 'Clear 1500 km' : 'Filter 1500 km'}
        </button>
        <a
          className="yv-earth-action-btn"
          href="/ontology/viewer?preset=catalog-bridges"
          onClick={(e) => {
            if (props.onNavigateSpa) {
              e.preventDefault();
              props.onNavigateSpa('observatory');
            }
          }}
        >
          Inspect in ATG 3D
        </a>
        <a
          className="yv-earth-action-btn"
          href={selected.kind === 'airport'
            ? selected.data.wiki_href
            : selected.kind === 'domain'
              ? selected.data.wiki_href
              : '/wiki'}
        >
          Open in Wiki
        </a>
      </div>
    </aside>
  ) : null;

  const vertexPanel = isEarthScale && vertexOpen && scenario ? (
    <aside className="yv-earth-vertex-panel" data-testid="earth-vertex-panel" aria-label="Vertex What-if Graph">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-type-badge">Vertex · What-if</span>
        <button type="button" className="atg-icon-close" aria-label="Close Vertex panel" onClick={() => setVertexOpen(false)}>×</button>
      </div>
      <h3>{scenario.anchorLabel}</h3>
      <svg className="yv-earth-vertex-svg" viewBox="0 0 368 196" role="img" aria-label="Directed Vertex impact graph">
        <defs>
          <marker id="yv-vtx-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M 0 0 L 8 4 L 0 8 z" fill={isNight ? '#94a3b8' : '#57534e'} />
          </marker>
          <marker id="yv-vtx-arrow-hot" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M 0 0 L 8 4 L 0 8 z" fill={isNight ? '#f97316' : '#b93815'} />
          </marker>
        </defs>
        {scenario.graphEdges.map((edge) => {
          const from = scenario.graphNodes.find((n) => n.id === edge.from);
          const to = scenario.graphNodes.find((n) => n.id === edge.to);
          if (!from || !to) return null;
          const stroke = edge.impacted
            ? (isNight ? '#f97316' : '#b93815')
            : (isNight ? '#64748b' : '#8c8578');
          return (
            <line
              key={edge.id}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={stroke}
              strokeWidth={edge.impacted ? 2 : 1.15}
              strokeDasharray={edge.impacted ? '4 3' : undefined}
              markerEnd={edge.impacted ? 'url(#yv-vtx-arrow-hot)' : 'url(#yv-vtx-arrow)'}
            />
          );
        })}
        {scenario.graphNodes.map((node) => {
          const fill = node.impacted
            ? (isNight ? '#f97316' : '#b93815')
            : node.kind === 'hub'
              ? (isNight ? '#60a5fa' : '#1d4ed8')
              : node.kind === 'domain'
                ? (isNight ? '#a78bfa' : '#6d28d9')
                : node.kind === 'country'
                  ? (isNight ? '#34d399' : '#15803d')
                  : (isNight ? '#334155' : '#fbfaf7');
          const textFill = node.impacted || node.kind === 'hub' || node.kind === 'domain' || node.kind === 'country'
            ? '#f7f5f0'
            : (isNight ? '#f3f4f6' : '#161614');
          const w = Math.max(52, node.shortLabel.length * 6.5 + 14);
          return (
            <g
              key={node.id}
              style={{ cursor: node.focusKind && node.focusId ? 'pointer' : 'default' }}
              onClick={() => {
                if (node.focusKind && node.focusId) {
                  focusObjectByKey(node.focusKind + ':' + node.focusId);
                }
              }}
            >
              <rect
                x={node.x - w / 2}
                y={node.y - 11}
                width={w}
                height={22}
                rx={3}
                fill={fill}
                stroke={isNight ? '#cbd5e1' : '#161614'}
                strokeWidth={node.kind === 'hub' ? 1.5 : 0.9}
              />
              <text
                x={node.x}
                y={node.y + 3.5}
                textAnchor="middle"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fontSize="8.5"
                fontWeight="700"
                fill={textFill}
              >
                {node.shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="yv-earth-whatif-row">
        <button
          type="button"
          data-testid="vertex-toggle-hub-disruption"
          className={vertexToggles.includes('hub-disruption') ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
          aria-pressed={vertexToggles.includes('hub-disruption')}
          onClick={() => toggleVertexFlag('hub-disruption')}
        >
          Hub Disruption
        </button>
        <button
          type="button"
          data-testid="vertex-toggle-corridor-cap"
          className={vertexToggles.includes('corridor-cap-50pct') ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
          aria-pressed={vertexToggles.includes('corridor-cap-50pct')}
          onClick={() => toggleVertexFlag('corridor-cap-50pct')}
        >
          Corridor Cap 50%
        </button>
        <button
          type="button"
          data-testid="vertex-toggle-cross-domain"
          className={vertexToggles.includes('cross-domain-ripple') ? 'yv-earth-whatif-btn yv-earth-whatif-btn-on' : 'yv-earth-whatif-btn'}
          aria-pressed={vertexToggles.includes('cross-domain-ripple')}
          onClick={() => toggleVertexFlag('cross-domain-ripple')}
        >
          Cross-Domain Ripple
        </button>
      </div>

      <div className="yv-earth-delta-strip">
        <div className={'yv-earth-delta-cell' + (scenario.metrics.affectedRoutes > 0 ? ' yv-earth-delta-cell-hot' : '')}>
          <span>Affected Routes</span>
          <b>{scenario.metrics.affectedRoutes}</b>
        </div>
        <div className={'yv-earth-delta-cell' + (scenario.metrics.affectedAirports > 0 ? ' yv-earth-delta-cell-hot' : '')}>
          <span>Airports</span>
          <b>{scenario.metrics.affectedAirports}</b>
        </div>
        <div className="yv-earth-delta-cell">
          <span>Dist. Δ km</span>
          <b>{'+' + Math.round(scenario.metrics.totalDistanceDeltaKm)}</b>
        </div>
        <div className="yv-earth-delta-cell">
          <span>Linked Domains</span>
          <b>{scenario.metrics.linkedDomainsCount}</b>
        </div>
      </div>

      <ul className="yv-earth-rules">
        {scenario.explanationRules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      <p className="yv-earth-pop-note">{'Scenario ID: ' + scenario.scenarioId + ' · diffs: ' + scenario.diffEntries.length}</p>
    </aside>
  ) : null;

  const sqlDrawer = sqlOpen ? (
    <section className="yv-earth-sql-drawer" data-testid="earth-sql-drawer" aria-label="Client Geo SQL drawer">
      <div className="yv-earth-drawer-head">
        <span className="yv-earth-pop-title" style={{ margin: 0 }}>
          Notebook Cell · Browser Web Worker SQL (0 server SQL calls · 0 external hosts)
        </span>
        <button type="button" className="atg-icon-close" aria-label="Close SQL drawer" onClick={() => setSqlOpen(false)}>×</button>
      </div>
      <div className="yv-earth-whatif-row" style={{ marginTop: '0.2rem' }}>
        {EARTH_MAP_SQL_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="yv-earth-link-chip"
            onClick={() => {
              setSqlText(p.sql);
              runClientSql(p.sql);
            }}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          className="yv-earth-action-btn yv-earth-action-primary"
          style={{ padding: '0.18rem 0.58rem' }}
          disabled={sqlState.busy}
          onClick={() => runClientSql(sqlText)}
        >
          {sqlState.busy ? 'Running…' : 'Run ▷'}
        </button>
      </div>
      <textarea
        value={sqlText}
        onChange={(e) => setSqlText(e.target.value)}
        aria-label="Client Geo SQL query"
      />
      {sqlState.error ? <p style={{ color: 'var(--yv-shu, #b93815)', fontSize: '0.74rem', margin: '0.35rem 0 0' }}>{sqlState.error}</p> : null}
      {sqlState.rows.length > 0 ? (
        <div className="yv-earth-sql-table-wrap">
          <table>
            <thead>
              <tr>{sqlState.columns.map((c) => <th key={c}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {sqlState.rows.slice(0, 30).map((row, idx) => (
                <tr key={idx}>
                  {sqlState.columns.map((c) => (
                    <td key={c}>{row[c] === null || row[c] === undefined ? '' : String(row[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="yv-earth-pop-note">
        {sqlState.telemetry
          ? `${sqlState.telemetry.rowCount} rows · ${sqlState.telemetry.elapsedMs} ms · ${sqlState.telemetry.bytesFetched} B · 0 server SQL calls`
          : 'Ready · geo_airports, geo_routes, geo_domain_anchors'}
      </p>
    </section>
  ) : null;

  const totalVisibleObjects = (showAirports ? filteredAirports.length : 0) + (showDomainAnchors ? filteredAnchors.length : 0);
  const totalVisibleArcs = showRoutes ? filteredRoutes.length : 0;
  const activeFrameMeta = cosmicFrame.frame;

  return (
    <main
      className="yv-earth-root"
      data-testid="earth-map-view"
      data-theme={theme}
      data-active-scale={activeScale}
      data-projection={projection}
      data-basemap-verified={String(countriesState.status === 'ready')}
      data-basemap-status={countriesState.status}
      data-basemap-cid={COUNTRIES_META.cid}
      data-basemap-features={String(countriesState.featureCount)}
      data-lod-skipped-scales={String(cosmicFrame.computeBudgetReceipt.skippedScalesCount)}
      data-lod-computed-modules={cosmicFrame.computeBudgetReceipt.computedModules.join(',')}
      data-lod-skipped-modules={cosmicFrame.computeBudgetReceipt.skippedModules.join(',')}
      data-epistemic-status={cosmicFrame.computeBudgetReceipt.epistemicStatus}
      data-selected-id={selectedCosmic?.id ?? selected?.id ?? ''}
      data-vertex-open={String(vertexOpen)}
      data-affected-routes={String(scenario?.metrics.affectedRoutes ?? 0)}
    >
      {shell.inSpaShell && shell.headerRightTarget
        ? createPortal(headerControls, shell.headerRightTarget)
        : (
          <header className="yv-earth-standalone-bar">
            <strong>Yataverse · Cosmic Twin</strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>{headerControls}</div>
          </header>
        )}

      <nav className="yv-cosmic-scale-bar" data-testid="cosmic-scale-bar" aria-label="Cosmic scale switcher">
        {COSMIC_SCALES.map((scaleId) => {
          const meta = COSMIC_REFERENCE_FRAMES[scaleId];
          const isCurrent = activeScale === scaleId;
          return (
            <button
              key={scaleId}
              type="button"
              data-testid={'scale-btn-' + scaleId}
              className={isCurrent ? 'yv-cosmic-scale-btn yv-cosmic-scale-btn-active' : 'yv-cosmic-scale-btn'}
              aria-pressed={isCurrent}
              onClick={() => switchScale(scaleId)}
            >
              {meta.label}
            </button>
          );
        })}
      </nav>

      <div className="yv-earth-canvas" ref={hostRef}>
        {isEarthScale ? (
          webGlOk ? (
            DeckGLComponent && deckViews ? (
              <DeckGLComponent
                key={projection}
                views={deckViews}
                viewState={activeViewState}
                onViewStateChange={(params: { viewState: Record<string, number> }) => {
                  const vs = params.viewState;
                  if (projection === 'globe') {
                    setGlobeViewState({
                      longitude: Number(vs.longitude ?? 132),
                      latitude: Number(vs.latitude ?? 24),
                      zoom: Number(vs.zoom ?? 1.85),
                    });
                  } else {
                    setMapViewState({
                      longitude: Number(vs.longitude ?? 118),
                      latitude: Number(vs.latitude ?? 24),
                      zoom: Number(vs.zoom ?? 1.95),
                      pitch: Number(vs.pitch ?? 0),
                      bearing: Number(vs.bearing ?? 0),
                    });
                  }
                }}
                controller={true}
                layers={deckLayers}
                getTooltip={(info: { object?: Record<string, unknown>; layer?: { id?: string } }) => {
                  const obj = info.object;
                  if (!obj) return null;
                  if (info.layer?.id === 'earth-airports') {
                    const a = obj as unknown as GeoAirportRow;
                    return { text: (a.iata ? a.iata + ' · ' : '') + a.name + ' (' + a.route_degree + ' corridors)' };
                  }
                  if (info.layer?.id === 'earth-domain-anchors-core') {
                    const d = obj as unknown as GeoDomainAnchorRow;
                    return { text: d.display_name + ' — ' + d.anchor_label };
                  }
                  if (info.layer?.id === 'earth-routes-arcs') {
                    const r = obj as unknown as GeoRouteRow;
                    return { text: r.origin_iata + ' ↔ ' + r.dest_iata + ' · ' + r.distance_km.toFixed(0) + ' km · ' + r.carrier_count + ' carrier(s)' };
                  }
                  if (info.layer?.id === 'earth-corridor-phase') {
                    return { text: String(obj.label ?? '') + ' · analytical-phase (not live ADS-B)' };
                  }
                  if (info.layer?.id === 'earth-subpoints') {
                    return { text: obj.id === 'subsolar' ? 'Subsolar Point (☉ Sun)' : 'Sublunar Point (☾ Moon)' };
                  }
                  if (info.layer?.id === 'earth-ne-50m-countries') {
                    const props = (obj.properties ?? {}) as Record<string, unknown>;
                    return { text: String(props.NAME_EN ?? props.NAME ?? props.ADMIN ?? '') };
                  }
                  return null;
                }}
                onError={() => setWebGlFailed(true)}
              />
            ) : (
              <div className="yv-earth-status-pill" data-testid="webgl-initializing">
                Initializing WebGL canvas…
              </div>
            )
          ) : (
            <div className="yv-earth-svg-wrap" data-testid="earth-svg-fallback">
              <img
                alt="Yataverse Earth Map SVG fallback"
                src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderEarthMapSvgString({ theme }))}
                style={{ width: '100%', height: 'auto', display: 'block', border: '1px solid var(--yv-rule, #d9d4c7)' }}
              />
            </div>
          )
        ) : (
          <CosmicScaleScene
            frameResult={cosmicFrame}
            theme={theme}
            webGlOk={webGlOk}
            DeckGLComponent={DeckGLComponent}
            layersModule={layersModule}
            coreModule={coreModule}
            selectedId={selectedCosmic?.id ?? null}
            resetNonce={cosmicResetNonce}
            onSelectObject={(obj) => {
              setSelected(null);
              setSelectedCosmic(obj);
            }}
            onWebGlError={() => setWebGlFailed(true)}
          />
        )}
      </div>

      {isEarthScale && countriesState.status === 'loading' ? (
        <div className="yv-earth-status-pill" data-testid="basemap-status">
          Verifying /ipfs Natural Earth 1:50m SHA-256…
        </div>
      ) : isEarthScale && countriesState.status === 'error' ? (
        <div className="yv-earth-status-pill yv-earth-status-pill-error" role="alert" data-testid="basemap-status">
          {'Basemap check failed: ' + countriesState.error}
        </div>
      ) : null}

      <TimelineBar
        activeScale={activeScale}
        epochMs={epochMs}
        anchorEpochMs={anchorEpochMs}
        formattedTime={cosmicFrame.formattedTime}
        ledgerObservedAt={ledgerObservedAt}
        playing={playing}
        playbackRateSecPerSec={playbackRateSecPerSec}
        computeBudgetReceipt={cosmicFrame.computeBudgetReceipt}
        onTogglePlay={() => setPlaying((p) => !p)}
        onChangeRate={(rate) => setPlaybackRateSecPerSec(rate)}
        onScrubEpochMs={(ms) => setEpochMs(ms)}
        onResetNow={() => {
          const nowMs = Math.floor(Date.now() / 1000) * 1000;
          setAnchorEpochMs(nowMs);
          setEpochMs(nowMs);
        }}
      />

      {/* Bottom-left compact control dock */}
      <div className="yv-earth-dock" data-testid="earth-map-dock" role="toolbar" aria-label="Earth Map controls">
        {isEarthScale ? (
          <>
            <button
              type="button"
              data-testid="map-proj-3d"
              className={projection === 'globe' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={projection === 'globe'}
              onClick={() => setProjection('globe')}
            >
              3D Globe
            </button>
            <button
              type="button"
              data-testid="map-proj-2d"
              className={projection === '2d' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={projection === '2d'}
              onClick={() => setProjection('2d')}
            >
              2D Map
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <div className="yv-earth-layers-wrap">
              <button
                type="button"
                className={layersOpen ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
                aria-expanded={layersOpen}
                onClick={() => setLayersOpen((v) => !v)}
              >
                Layers ▾
              </button>
              {layersOpen ? (
                <div className="yv-earth-layers-popover" data-testid="earth-layers-popover">
                  <div className="yv-earth-pop-sec">
                    <p className="yv-earth-pop-title">Yataverse /ipfs Basemap (0 External APIs)</p>
                    <div className="yv-earth-pop-list">
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showCountries} onChange={(e) => setShowCountries(e.target.checked)} />
                          Countries 1:50m
                        </span>
                        <span className="yv-earth-pin-ok">{countriesState.status === 'ready' ? 'SHA-256 ✓' : '…'}</span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showGraticule} onChange={(e) => setShowGraticule(e.target.checked)} />
                          30° Graticule
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showDayNight} onChange={(e) => setShowDayNight(e.target.checked)} />
                          Day/Night &amp; Moon
                        </span>
                        <span className="yv-earth-pop-note" style={{ margin: 0 }}>60s cache</span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showRoads} onChange={(e) => setShowRoads(e.target.checked)} />
                          Roads 1:10m (on-demand)
                        </span>
                        <span className="yv-earth-pop-note" style={{ margin: 0 }}>
                          {showRoads
                            ? roadsState.status === 'ready' ? '✓' : roadsState.status === 'error' ? 'err' : 'loading'
                            : Math.round(ROADS_META.gzipBytes / 1024 / 1024 * 10) / 10 + ' MB'}
                        </span>
                      </label>
                    </div>
                    <p className="yv-earth-pop-note">
                      {'/ipfs/' + COUNTRIES_META.cid.slice(0, 16) + '… · ' + COUNTRIES_META.license}
                    </p>
                  </div>
                  <div className="yv-earth-pop-sec">
                    <p className="yv-earth-pop-title">Ontology Layers</p>
                    <div className="yv-earth-pop-list">
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showAirports} onChange={(e) => setShowAirports(e.target.checked)} />
                          {'Airports (' + filteredAirports.length + ')'}
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} />
                          {'Corridors (' + filteredRoutes.length + ')'}
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showCorridorPhase} onChange={(e) => setShowCorridorPhase(e.target.checked)} />
                          Corridor Phase (analytical)
                        </span>
                      </label>
                      <label className="yv-earth-pop-check">
                        <span className="yv-earth-pop-check-left">
                          <input type="checkbox" checked={showDomainAnchors} onChange={(e) => setShowDomainAnchors(e.target.checked)} />
                          {'Domain Anchors (' + filteredAnchors.length + ')'}
                        </span>
                      </label>
                    </div>
                  </div>
                  <div className="yv-earth-pop-sec">
                    <p className="yv-earth-pop-title">Conceptual Domains (ATG-Only)</p>
                    <div className="yv-earth-conceptual-list">
                      {unanchoredDomains.map((d) => (
                        <a key={d.domain_id} className="yv-earth-conceptual-chip" href={d.atg_href}>
                          {d.domain_id}
                        </a>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className={spatialFilter === 'all' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={spatialFilter === 'all'}
              onClick={() => setSpatialFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              className={spatialFilter === 'viewport' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={spatialFilter === 'viewport'}
              onClick={() => setSpatialFilter('viewport')}
            >
              BBox
            </button>
            <button
              type="button"
              className={spatialFilter === 'radius' ? 'yv-earth-btn yv-earth-btn-active' : 'yv-earth-btn'}
              aria-pressed={spatialFilter === 'radius'}
              onClick={() => setSpatialFilter('radius')}
            >
              1500km
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              data-testid="vertex-toggle"
              aria-label="Toggle Vertex What-if graph"
              className={vertexOpen ? 'yv-earth-btn yv-earth-btn-vertex yv-earth-btn-active' : 'yv-earth-btn yv-earth-btn-vertex'}
              aria-pressed={vertexOpen}
              onClick={() => {
                setVertexOpen((prev) => {
                  const next = !prev;
                  if (next) setSqlOpen(false);
                  return next;
                });
              }}
            >
              Vertex
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="yv-earth-btn"
              onClick={() => setCosmicResetNonce((n) => n + 1)}
            >
              Reset View
            </button>
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            {activeFrameMeta.childScale ? (
              <button
                type="button"
                className="yv-earth-btn"
                onClick={() => switchScale(activeFrameMeta.childScale!)}
              >
                {'Zoom In · ' + COSMIC_REFERENCE_FRAMES[activeFrameMeta.childScale].shortLabel}
              </button>
            ) : null}
            {activeFrameMeta.parentScale ? (
              <button
                type="button"
                className="yv-earth-btn"
                onClick={() => switchScale(activeFrameMeta.parentScale!)}
              >
                {'Zoom Out · ' + COSMIC_REFERENCE_FRAMES[activeFrameMeta.parentScale].shortLabel}
              </button>
            ) : null}
            <span className="yv-earth-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className="yv-earth-btn yv-earth-btn-vertex"
              onClick={() => {
                setProjection('globe');
                switchScale('earth');
              }}
            >
              L0 Earth 3D
            </button>
          </>
        )}
      </div>

      {/* Bottom-center compact Sumi telemetry capsule */}
      <div className="yv-earth-capsule-wrap">
        <button
          type="button"
          className="yv-earth-capsule"
          data-testid="earth-sql-capsule"
          aria-expanded={sqlOpen}
          onClick={() => {
            setSqlOpen((prev) => {
              const next = !prev;
              if (next) setLayersOpen(false);
              return next;
            });
          }}
        >
          <span>{isEarthScale ? 'Earth Map' : activeFrameMeta.label}</span>
          <span className="atg-capsule-sep">|</span>
          <span className="atg-capsule-cmd">SQL ⌘J</span>
          <span className="atg-capsule-sep">|</span>
          {isEarthScale ? (
            <span>
              {totalVisibleObjects + ' obj · ' + totalVisibleArcs + ' arcs · '}
              <span className={countriesState.status === 'ready' ? 'yv-earth-capsule-ok' : undefined}>
                {countriesState.status === 'ready' ? 'Basemap SHA-256 ✓' : 'Basemap …'}
              </span>
            </span>
          ) : (
            <span>
              {activeFrameMeta.frameId + ' · '}
              <span className="yv-earth-capsule-ok">0 external hosts</span>
            </span>
          )}
        </button>
      </div>

      {vertexPanel}
      {objectView}
      {sqlDrawer}
    </main>
  );
}
