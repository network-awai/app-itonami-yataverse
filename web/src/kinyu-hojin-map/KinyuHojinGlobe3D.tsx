// AWAI-5212: Interactive deck.gl _GlobeView (globe-3d) component for /ontology/kinyu-hojin-map.
// Reuses web/src/earth-map/basemap-loader.mts (same-origin /ipfs/ Natural Earth 50m CC0, two-pin SHA-256)
// and web/src/atg/theme.mts (Sumi & Washi jewel palette).
// Zero external map APIs, zero node:* imports, zero private repo strings.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { JEWEL_PALETTE_NIGHT, JEWEL_PALETTE_PAPER, type YataverseTheme } from '../atg/theme.mts';

function hasWebGlContext(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}
import { loadVerifiedBasemapLayer, type LoadedBasemapLayer } from '../earth-map/basemap-loader.mts';
import { selectFrontHemisphereGlobeLabels, type GlobeLabelCandidate, type GlobeViewCamera } from './globe-labels.mts';
import type { KinyuHojinMapArc, KinyuHojinMapPoint } from './map-data.mts';
import type {
  HydratedHojinArc,
  HydratedHojinPoint,
  HydratedShijoArc,
  HydratedShijoCountry,
  HydratedShijoVenue,
  HydratedWaveOverlays20261229,
} from './overlays-loader.mts';

type DeckLayersMap = Record<string, new (props: Record<string, unknown>) => unknown>;
type DeckCoreMap = Record<string, unknown>;

export type GlobeOverlaySelection =
  | { kind: 'hojin'; item: HydratedHojinPoint }
  | { kind: 'shijo-venue'; item: HydratedShijoVenue }
  | { kind: 'shijo-country'; item: HydratedShijoCountry }
  | { kind: 'hojin-arc'; item: HydratedHojinArc }
  | { kind: 'shijo-arc'; item: HydratedShijoArc };

export interface KinyuHojinGlobe3DProps {
  readonly theme: YataverseTheme;
  readonly points: readonly KinyuHojinMapPoint[];
  readonly arcs: readonly KinyuHojinMapArc[];
  readonly overlays: HydratedWaveOverlays20261229;
  readonly showHojinWave4: boolean;
  readonly showShijoWave2: boolean;
  readonly selectedPointId: string | null;
  readonly selectedArcId: string | null;
  readonly viewState: GlobeViewCamera;
  readonly onViewStateChange: (next: GlobeViewCamera) => void;
  readonly onSelectPoint: (pt: KinyuHojinMapPoint) => void;
  readonly onSelectArc: (arc: KinyuHojinMapArc) => void;
  readonly onSelectOverlay: (sel: GlobeOverlaySelection) => void;
  readonly onWebGlUnavailable: () => void;
  readonly baseMapCid: string;
}

// 12x6 quad grid prevents _GlobeView earcut inversion across the poles (same pattern as EarthMapView.tsx).
const GLOBE_OCEAN_TILES: Array<{ polygon: [number, number][] }> = (() => {
  const tiles: Array<{ polygon: [number, number][] }> = [];
  for (let lon = -180; lon < 180; lon += 30) {
    for (let lat = -90; lat < 90; lat += 30) {
      const lat0 = Math.max(-89.9, lat);
      const lat1 = Math.min(89.9, lat + 30);
      tiles.push({
        polygon: [
          [lon, lat0],
          [lon + 30, lat0],
          [lon + 30, lat1],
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
    const p: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 5) p.push([lon, lat]);
    lines.push({ path: p });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const p: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) p.push([lon, lat]);
    lines.push({ path: p });
  }
  return lines;
})();

function sphericalMidpoint(lon1: number, lat1: number, lon2: number, lat2: number): [number, number] {
  const r = Math.PI / 180;
  const f1 = lat1 * r;
  const l1 = lon1 * r;
  const f2 = lat2 * r;
  const l2 = lon2 * r;
  const bx = Math.cos(f2) * Math.cos(l2 - l1);
  const by = Math.cos(f2) * Math.sin(l2 - l1);
  const f3 = Math.atan2(Math.sin(f1) + Math.sin(f2), Math.sqrt((Math.cos(f1) + bx) ** 2 + by ** 2));
  const l3 = l1 + Math.atan2(by, Math.cos(f1) + bx);
  return [l3 / r, f3 / r];
}

function buildCrossSegments(lon: number, lat: number, dDeg: number, alt: number): Array<{ path: [number, number, number][] }> {
  const cosLat = Math.max(0.28, Math.cos((lat * Math.PI) / 180));
  const dx = dDeg / cosLat;
  const dy = dDeg;
  return [
    { path: [[lon - dx, lat - dy, alt], [lon + dx, lat + dy, alt]] },
    { path: [[lon + dx, lat - dy, alt], [lon - dx, lat + dy, alt]] },
  ];
}

function buildOctagonRing(lon: number, lat: number, rDeg: number, alt: number): [number, number, number][] {
  const cosLat = Math.max(0.28, Math.cos((lat * Math.PI) / 180));
  const ring: [number, number, number][] = [];
  for (let i = 0; i <= 8; i += 1) {
    const a = ((i * 45 + 22.5) * Math.PI) / 180;
    ring.push([lon + (Math.cos(a) * rDeg) / cosLat, lat + Math.sin(a) * rDeg, alt]);
  }
  return ring;
}

const FLAGSHIP_LABEL_IDS: Readonly<Record<string, { text: string; priority: number }>> = {
  'payrail:mir': { text: 'Mir (BLOCKED)', priority: 1 },
  'cb:fed': { text: 'Fed · UST', priority: 2 },
  'cb:boj': { text: 'BOJ · Tokyo', priority: 2 },
  'cb:ecb': { text: 'ECB · Frankfurt', priority: 2 },
  'cb:boe': { text: 'BOE · London', priority: 2 },
  'cb:mas': { text: 'MAS · Singapore', priority: 2 },
  'cb:bcb': { text: 'BCB · Brasília', priority: 3 },
  'cb:rbi': { text: 'RBI · Mumbai', priority: 3 },
  'cb:rba': { text: 'RBA · Sydney', priority: 3 },
  'cb:banxico': { text: 'Banxico · Mexico', priority: 4 },
  'cb:bcra': { text: 'BCRA · Buenos Aires', priority: 4 },
  'cb:bis': { text: 'BIS · Basel', priority: 4 },
  'cb:cbn': { text: 'CBN · Abuja', priority: 4 },
  'cb:sama': { text: 'SAMA · Riyadh', priority: 4 },
  'cb:hkma': { text: 'HKMA · Hong Kong', priority: 5 },
  'cb:bok': { text: 'BOK · Seoul', priority: 5 },
  'mic:XNYS': { text: 'NYSE · NY', priority: 3 },
  'mic:BVMF': { text: 'B3 · São Paulo', priority: 4 },
};

const SHIJO_LABEL_PRIORITIES: Readonly<Record<string, { text: string; priority: number }>> = {
  XNYS: { text: 'XNYS (3,219)', priority: 2 },
  ESMA: { text: 'ESMA (17,440)', priority: 2 },
  XTAI: { text: 'TWSE · XTAI', priority: 2 },
  COIN: { text: 'Coinbase WSS', priority: 3 },
  XCME: { text: 'CME · Chicago', priority: 4 },
  XPAR: { text: 'Euronext · Paris', priority: 5 },
  XSTO: { text: 'Stockholm', priority: 5 },
  XMAD: { text: 'Madrid', priority: 5 },
};

export function KinyuHojinGlobe3D(props: KinyuHojinGlobe3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 1120, h: 590 });
  const [DeckGLComponent, setDeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [layersModule, setLayersModule] = useState<DeckLayersMap | null>(null);
  const [coreModule, setCoreModule] = useState<DeckCoreMap | null>(null);
  const [webGlOk, setWebGlOk] = useState<boolean>(() => hasWebGlContext());
  const [basemapState, setBasemapState] = useState<
    | { status: 'loading'; layer: null; error: null }
    | { status: 'ready'; layer: LoadedBasemapLayer; error: null }
    | { status: 'error'; layer: null; error: string }
  >({ status: 'loading', layer: null, error: null });
  const [hoverInfo, setHoverInfo] = useState<{ title: string; meta: string } | null>(null);

  const isNight = props.theme === 'night';
  const palette = isNight ? JEWEL_PALETTE_NIGHT : JEWEL_PALETTE_PAPER;

  // Measure host size for non-overlapping front-hemisphere label culling.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load deck.gl 9.4.2 dynamically (zero new deps, already bundled in repo).
  useEffect(() => {
    if (!webGlOk) {
      props.onWebGlUnavailable();
      return;
    }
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
        if (!cancelled) {
          setWebGlOk(false);
          props.onWebGlUnavailable();
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webGlOk]);

  // Same-origin Yataverse /ipfs/ Natural Earth 50m countries (two-pin SHA-256 verified, 0 external requests).
  useEffect(() => {
    let cancelled = false;
    void loadVerifiedBasemapLayer('ne_50m_admin_0_countries')
      .then((layer) => {
        if (!cancelled) setBasemapState({ status: 'ready', layer, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setBasemapState({
            status: 'error',
            layer: null,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => { cancelled = true; };
  }, []);

  const globeViews = useMemo(() => {
    if (!coreModule) return undefined;
    const GlobeView = coreModule._GlobeView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    if (!GlobeView) return undefined;
    return [new GlobeView({ id: 'kinyu-hojin-globe', resolution: 10 })];
  }, [coreModule]);

  // Compute front-hemisphere, non-overlapping labels.
  const placedLabels = useMemo(() => {
    const candidates: GlobeLabelCandidate[] = [];
    for (const pt of props.points) {
      const isSelected = pt.id === props.selectedPointId;
      const flagship = FLAGSHIP_LABEL_IDS[pt.id];
      if (isSelected || pt.sanctionedBlocked || flagship) {
        candidates.push({
          id: pt.id,
          text: flagship?.text ?? pt.shortLabel ?? pt.name,
          lon: pt.lon,
          lat: pt.lat,
          priority: isSelected ? 0 : (flagship?.priority ?? 1),
          colorKind: pt.sanctionedBlocked
            ? 'sanctioned'
            : pt.layer === 'central-banks'
              ? 'central-bank'
              : pt.layer === 'mic-exchanges'
                ? 'exchange'
                : pt.layer === 'payment-rails'
                  ? 'rail'
                  : 'default',
        });
      }
    }
    if (props.showShijoWave2) {
      for (const v of props.overlays.shijoVenues) {
        const meta = SHIJO_LABEL_PRIORITIES[v.venueId];
        if (!meta) continue;
        candidates.push({
          id: `shijo:${v.venueId}`,
          text: meta.text,
          lon: v.lon,
          lat: v.lat,
          priority: meta.priority,
          colorKind: 'venue',
        });
      }
    }
    return selectFrontHemisphereGlobeLabels(candidates, props.viewState, canvasSize.w, canvasSize.h);
  }, [props.points, props.selectedPointId, props.showShijoWave2, props.overlays.shijoVenues, props.viewState, canvasSize.w, canvasSize.h]);

  // Mir sanctioned-blocked visual geometries (octagon + hatch lines + X cross + midpoint X markers on blocked arcs).
  const mirCrossPaths = useMemo(() => {
    const mir = props.points.find((p) => p.sanctionedBlocked);
    const out: Array<{ path: [number, number, number][]; kind: 'ring' | 'hatch' | 'cross' | 'arc-x' }> = [];
    if (mir) {
      out.push({ path: buildOctagonRing(mir.lon, mir.lat, 1.9, 65_000), kind: 'ring' });
      const cosLat = Math.max(0.28, Math.cos((mir.lat * Math.PI) / 180));
      // Subtle diagonal hatch inside octagon
      for (const offset of [-0.8, 0, 0.8]) {
        const span = 1.18 - Math.abs(offset) * 0.38;
        out.push({
          path: [
            [mir.lon + (offset - span) / cosLat, mir.lat - span, 62_000],
            [mir.lon + (offset + span) / cosLat, mir.lat + span, 62_000],
          ],
          kind: 'hatch',
        });
      }
      for (const seg of buildCrossSegments(mir.lon, mir.lat, 1.35, 72_000)) {
        out.push({ path: seg.path, kind: 'cross' });
      }
    }
    for (const arc of props.arcs) {
      if (arc.epistemicStatus === 'sanctioned-blocked') {
        const [mlon, mlat] = sphericalMidpoint(arc.fromLon, arc.fromLat, arc.toLon, arc.toLat);
        for (const seg of buildCrossSegments(mlon, mlat, 1.5, 220_000)) {
          out.push({ path: seg.path, kind: 'arc-x' });
        }
      }
    }
    return out;
  }, [props.points, props.arcs]);

  const deckLayers = useMemo(() => {
    if (!DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const SolidPolygonLayer = L.SolidPolygonLayer;
    const GeoJsonLayer = L.GeoJsonLayer;
    const PathLayer = L.PathLayer;
    const ArcLayer = L.ArcLayer;
    const ScatterplotLayer = L.ScatterplotLayer;
    const TextLayer = L.TextLayer;
    const built: unknown[] = [];

    const cobaltRgb = palette.cobalt.rgb;
    const vermilionRgb = palette.vermilion.rgb;
    const viridianRgb = palette.viridian.rgb;
    const ochreRgb = palette.ochre.rgb;
    const plumRgb = palette.plum.rgb;
    const tealRgb = palette.teal.rgb;
    const mutedRgb: [number, number, number, number] = isNight ? [148, 163, 184, 190] : [140, 133, 120, 195];
    const lineBg: [number, number, number, number] = isNight ? [11, 14, 22, 235] : [247, 245, 240, 240];

    // 1. Sphere Ocean
    if (SolidPolygonLayer) {
      built.push(new SolidPolygonLayer({
        id: 'kh-globe-ocean',
        data: GLOBE_OCEAN_TILES,
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: isNight ? [14, 22, 38, 255] : [212, 208, 196, 255],
        pickable: false,
        updateTriggers: { getFillColor: [isNight] },
      }));
    }

    // 2. Self-hosted Natural Earth 1:50m Admin 0 Countries (/ipfs/ two-pin SHA-256 verified)
    if (basemapState.status === 'ready' && GeoJsonLayer) {
      built.push(new GeoJsonLayer({
        id: 'kh-ne-50m-countries',
        data: basemapState.layer.geojson,
        filled: true,
        stroked: true,
        pickable: false,
        getFillColor: isNight ? [28, 36, 54, 255] : [248, 245, 238, 255],
        getLineColor: isNight ? [74, 88, 118, 235] : [126, 119, 106, 240],
        lineWidthUnits: 'pixels',
        getLineWidth: 0.9,
        lineWidthMinPixels: 0.65,
        updateTriggers: { getFillColor: [isNight], getLineColor: [isNight] },
      }));
    }

    // 3. 30-degree graticule
    if (PathLayer) {
      built.push(new PathLayer({
        id: 'kh-globe-graticule',
        data: GRATICULE_PATHS,
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: isNight ? [48, 60, 84, 120] : [178, 172, 158, 130],
        getWidth: 0.8,
        widthUnits: 'pixels',
        pickable: false,
        updateTriggers: { getColor: [isNight] },
      }));
    }

    // 4. Shijo Wave 2 country issuer clusters (31 countries)
    if (props.showShijoWave2 && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'kh-shijo-w2-countries',
        data: props.overlays.shijoCountries,
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.15,
        getPosition: (c: HydratedShijoCountry) => c.position,
        getRadius: (c: HydratedShijoCountry) => Math.max(5.5, Math.min(18, 4.5 + Math.sqrt(Math.max(1, c.issuerCount)) * 0.14)),
        getFillColor: [ochreRgb[0], ochreRgb[1], ochreRgb[2], isNight ? 48 : 34],
        getLineColor: [ochreRgb[0], ochreRgb[1], ochreRgb[2], 210],
        pickable: true,
        onHover: (info: { object?: HydratedShijoCountry }) => {
          if (info.object) {
            setHoverInfo({
              title: `${info.object.name} (${info.object.iso2})`,
              meta: `Shijo Wave 2 · ${info.object.issuerCount.toLocaleString('en-US')} issuers · observed`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: HydratedShijoCountry }) => {
          if (info.object) props.onSelectOverlay({ kind: 'shijo-country', item: info.object });
        },
        updateTriggers: { getFillColor: [isNight], getLineColor: [isNight] },
      }));
    }

    // 5. Hojin Wave 4 ownership great-circle arcs (53 arcs)
    if (props.showHojinWave4 && ArcLayer) {
      built.push(new ArcLayer({
        id: 'kh-hojin-w4-arcs',
        data: props.overlays.hojinArcs,
        greatCircle: true,
        numSegments: 36,
        getHeight: 0.17,
        widthUnits: 'pixels',
        getSourcePosition: (a: HydratedHojinArc) => a.fromCoord,
        getTargetPosition: (a: HydratedHojinArc) => a.toCoord,
        getWidth: (a: HydratedHojinArc) => Math.max(1.0, Math.min(3.2, 0.8 + Math.log2(a.count + 1) * 0.5)),
        getSourceColor: (a: HydratedHojinArc) =>
          a.relKind === 'direct-parent' ? [cobaltRgb[0], cobaltRgb[1], cobaltRgb[2], 145] : [mutedRgb[0], mutedRgb[1], mutedRgb[2], 115],
        getTargetColor: (a: HydratedHojinArc) =>
          a.relKind === 'direct-parent' ? [tealRgb[0], tealRgb[1], tealRgb[2], 145] : [mutedRgb[0], mutedRgb[1], mutedRgb[2], 115],
        pickable: true,
        onHover: (info: { object?: HydratedHojinArc }) => {
          if (info.object) {
            setHoverInfo({
              title: `${info.object.fromCountry} → ${info.object.toCountry}`,
              meta: `Hojin Wave 4 · ${info.object.relKind} · ${info.object.count} links · observed`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: HydratedHojinArc }) => {
          if (info.object) props.onSelectOverlay({ kind: 'hojin-arc', item: info.object });
        },
        updateTriggers: { getSourceColor: [isNight], getTargetColor: [isNight] },
      }));
    }

    // 6. Shijo Wave 2 market settlement/reporting great-circle arcs (8 arcs)
    if (props.showShijoWave2 && ArcLayer) {
      built.push(new ArcLayer({
        id: 'kh-shijo-w2-arcs',
        data: props.overlays.shijoArcs,
        greatCircle: true,
        numSegments: 40,
        getHeight: 0.25,
        widthUnits: 'pixels',
        getSourcePosition: (a: HydratedShijoArc) => a.fromCoord,
        getTargetPosition: (a: HydratedShijoArc) => a.toCoord,
        getWidth: (a: HydratedShijoArc) => Math.max(1.8, Math.min(3.8, 1.3 + Math.log10(a.count + 1) * 0.6)),
        getSourceColor: [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 210],
        getTargetColor: [ochreRgb[0], ochreRgb[1], ochreRgb[2], 220],
        pickable: true,
        onHover: (info: { object?: HydratedShijoArc }) => {
          if (info.object) {
            setHoverInfo({
              title: `${info.object.fromVenue} → ${info.object.toVenue}`,
              meta: `Shijo Wave 2 · ${info.object.relKind} · ${info.object.count.toLocaleString('en-US')} entities`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: HydratedShijoArc }) => {
          if (info.object) props.onSelectOverlay({ kind: 'shijo-arc', item: info.object });
        },
        updateTriggers: { getSourceColor: [isNight], getTargetColor: [isNight] },
      }));
    }

    // 7. Core kinyu-kessai multi-hop corridor arcs (Mir sanctioned-blocked bold vermilion!)
    if (ArcLayer) {
      built.push(new ArcLayer({
        id: 'kh-kinyu-corridors',
        data: props.arcs,
        greatCircle: true,
        numSegments: 42,
        getHeight: (a: KinyuHojinMapArc) => (a.epistemicStatus === 'sanctioned-blocked' ? 0.30 : 0.20),
        widthUnits: 'pixels',
        getSourcePosition: (a: KinyuHojinMapArc) => [a.fromLon, a.fromLat],
        getTargetPosition: (a: KinyuHojinMapArc) => [a.toLon, a.toLat],
        getWidth: (a: KinyuHojinMapArc) => {
          if (a.id === props.selectedArcId) return 3.6;
          if (a.epistemicStatus === 'sanctioned-blocked') return 3.0;
          return 1.3;
        },
        getSourceColor: (a: KinyuHojinMapArc) =>
          a.epistemicStatus === 'sanctioned-blocked'
            ? [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 245]
            : a.resolved
              ? [tealRgb[0], tealRgb[1], tealRgb[2], 145]
              : [mutedRgb[0], mutedRgb[1], mutedRgb[2], 130],
        getTargetColor: (a: KinyuHojinMapArc) =>
          a.epistemicStatus === 'sanctioned-blocked'
            ? [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 245]
            : a.resolved
              ? [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 135]
              : [mutedRgb[0], mutedRgb[1], mutedRgb[2], 130],
        pickable: true,
        onHover: (info: { object?: KinyuHojinMapArc }) => {
          if (info.object) {
            setHoverInfo({
              title: info.object.label,
              meta: `${info.object.hops} hops · ${info.object.resolved ? 'resolved' : 'blocked'} · ${info.object.epistemicStatus}`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: KinyuHojinMapArc }) => {
          if (info.object) props.onSelectArc(info.object);
        },
        updateTriggers: { getWidth: [props.selectedArcId], getSourceColor: [isNight], getTargetColor: [isNight] },
      }));
    }

    // 8. Hojin Wave 4 entities (1,568 pts: issuers, nonprofits, exchanges)
    if (props.showHojinWave4 && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'kh-hojin-w4-points',
        data: props.overlays.hojinPoints,
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getPosition: (p: HydratedHojinPoint) => p.position,
        getRadius: (p: HydratedHojinPoint) =>
          p.entityKind === 'exchange' ? (p.licenseDisposition === 'admitted' ? 5.6 : 4.2) : 2.5,
        getLineWidth: (p: HydratedHojinPoint) => (p.entityKind === 'exchange' ? 1.3 : 0.45),
        getFillColor: (p: HydratedHojinPoint) => {
          if (p.entityKind === 'exchange') return p.licenseDisposition === 'admitted' ? plumRgb : mutedRgb;
          if (p.entityKind === 'nonprofit') return [tealRgb[0], tealRgb[1], tealRgb[2], 205];
          return [cobaltRgb[0], cobaltRgb[1], cobaltRgb[2], 190];
        },
        getLineColor: lineBg,
        pickable: true,
        onHover: (info: { object?: HydratedHojinPoint }) => {
          if (info.object) {
            setHoverInfo({
              title: info.object.name,
              meta: `Hojin Wave 4 · ${info.object.entityKind} · ${info.object.country} · ${info.object.license}`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: HydratedHojinPoint }) => {
          if (info.object) props.onSelectOverlay({ kind: 'hojin', item: info.object });
        },
        updateTriggers: { getFillColor: [isNight], getLineColor: [isNight] },
      }));
    }

    // 9. Core kinyu-kessai points
    if (ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'kh-kinyu-points',
        data: props.points,
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getPosition: (p: KinyuHojinMapPoint) => [p.lon, p.lat],
        getRadius: (p: KinyuHojinMapPoint) => {
          if (p.sanctionedBlocked) return 11;
          if (p.id === props.selectedPointId) return 8.5;
          if (p.layer === 'sovereign-macro') return p.subkind === 'country-macro' ? 3.2 : 6.8;
          if (p.layer === 'central-banks') return p.subkind === 'central-bank-wikidata' ? 3.0 : 5.2;
          if (p.layer === 'mic-exchanges') return p.subkind === 'mic-venue-cluster' ? 3.4 : 5.4;
          if (p.layer === 'payment-rails') return 3.6;
          return 3.4;
        },
        getLineWidth: (p: KinyuHojinMapPoint) => (p.sanctionedBlocked ? 2.2 : p.id === props.selectedPointId ? 2.0 : 0.8),
        getFillColor: (p: KinyuHojinMapPoint) => {
          if (p.sanctionedBlocked) return [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 70];
          if (p.layer === 'central-banks') return viridianRgb;
          if (p.layer === 'mic-exchanges') return p.disposition === 'rejected' ? vermilionRgb : plumRgb;
          if (p.layer === 'listed-nonprofits') return cobaltRgb;
          if (p.layer === 'sovereign-macro') return [ochreRgb[0], ochreRgb[1], ochreRgb[2], 145];
          return p.epistemicStatus === 'unverified' ? mutedRgb : tealRgb;
        },
        getLineColor: (p: KinyuHojinMapPoint) => (p.sanctionedBlocked ? vermilionRgb : lineBg),
        pickable: true,
        onHover: (info: { object?: KinyuHojinMapPoint }) => {
          if (info.object) {
            setHoverInfo({
              title: info.object.name,
              meta: `${info.object.layer} · ${info.object.countryIso3} · ${info.object.coordPrecision} · ${info.object.epistemicStatus}`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: KinyuHojinMapPoint }) => {
          if (info.object) props.onSelectPoint(info.object);
        },
        updateTriggers: {
          getRadius: [props.selectedPointId],
          getLineWidth: [props.selectedPointId],
          getFillColor: [isNight],
          getLineColor: [isNight],
        },
      }));
    }

    // 10. Shijo Wave 2 market venues (23 prominent ringed markers)
    if (props.showShijoWave2 && ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'kh-shijo-w2-venues',
        data: props.overlays.shijoVenues,
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.6,
        getPosition: (v: HydratedShijoVenue) => v.position,
        getRadius: (v: HydratedShijoVenue) => Math.max(5.5, Math.min(10.5, 4.8 + Math.log10(v.entityCount + 1) * 1.2)),
        getFillColor: (v: HydratedShijoVenue) => {
          if (v.kind === 'equity-exchange') return vermilionRgb;
          if (v.kind === 'central-bank-or-regulator') return ochreRgb;
          if (v.kind === 'crypto-venue') return tealRgb;
          return cobaltRgb;
        },
        getLineColor: lineBg,
        pickable: true,
        onHover: (info: { object?: HydratedShijoVenue }) => {
          if (info.object) {
            setHoverInfo({
              title: `${info.object.name} (${info.object.mic})`,
              meta: `Shijo Wave 2 · ${info.object.kind} · ${info.object.entityCount.toLocaleString('en-US')} entities`,
            });
          } else {
            setHoverInfo(null);
          }
        },
        onClick: (info: { object?: HydratedShijoVenue }) => {
          if (info.object) props.onSelectOverlay({ kind: 'shijo-venue', item: info.object });
        },
        updateTriggers: { getFillColor: [isNight], getLineColor: [isNight] },
      }));
    }

    // 11. Mir sanctioned-blocked octagon + hatch + vermilion X cross (always high visibility)
    if (PathLayer && mirCrossPaths.length > 0) {
      built.push(new PathLayer({
        id: 'kh-mir-sanctioned-cross',
        data: mirCrossPaths,
        getPath: (d: { path: [number, number, number][] }) => d.path,
        getColor: (d: { kind: string }) =>
          d.kind === 'cross'
            ? (isNight ? [255, 244, 236, 255] : [22, 22, 20, 255])
            : [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 255],
        getWidth: (d: { kind: string }) => (d.kind === 'ring' || d.kind === 'arc-x' ? 2.6 : d.kind === 'cross' ? 2.2 : 1.5),
        widthUnits: 'pixels',
        pickable: false,
        updateTriggers: { getColor: [isNight] },
      }));
    }

    // 12. Non-overlapping front-hemisphere monospace labels
    if (TextLayer && placedLabels.length > 0) {
      built.push(new TextLayer({
        id: 'kh-globe-labels',
        data: placedLabels,
        getPosition: (d: { position: readonly [number, number, number] }) => d.position,
        getText: (d: { text: string }) => d.text,
        getSize: 11,
        sizeUnits: 'pixels',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontWeight: 600,
        getColor: (d: { colorKind: string }) =>
          d.colorKind === 'sanctioned'
            ? [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 255]
            : isNight
              ? [243, 244, 246, 245]
              : [22, 22, 20, 245],
        background: true,
        getBackgroundColor: (d: { colorKind: string }) =>
          d.colorKind === 'sanctioned'
            ? (isNight ? [64, 20, 12, 238] : [253, 238, 232, 242])
            : isNight
              ? [16, 20, 30, 220]
              : [247, 245, 240, 230],
        backgroundPadding: [4, 2],
        getBorderColor: (d: { colorKind: string }) =>
          d.colorKind === 'sanctioned'
            ? [vermilionRgb[0], vermilionRgb[1], vermilionRgb[2], 255]
            : isNight
              ? [48, 60, 84, 200]
              : [217, 212, 199, 235],
        getBorderWidth: 1,
        getPixelOffset: (d: { colorKind: string }) => (d.colorKind === 'sanctioned' ? [0, -20] : [0, -14]),
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'bottom',
        parameters: { depthCompare: 'always', depthWriteEnabled: false },
        pickable: false,
        updateTriggers: {
          getColor: [isNight],
          getBackgroundColor: [isNight],
          getBorderColor: [isNight],
        },
      }));
    }

    return built;
  }, [
    DeckGLComponent,
    layersModule,
    basemapState,
    isNight,
    palette,
    props,
    mirCrossPaths,
    placedLabels,
  ]);

  return (
    <div
      ref={hostRef}
      className="kh-globe-stage"
      data-testid="kh-globe-3d-canvas"
      data-projection="globe-3d"
      data-deck-view="_GlobeView"
      data-basemap-status={basemapState.status}
      data-basemap-cid={props.baseMapCid}
      data-external-map-api-used="false"
      data-labels-placed={placedLabels.length}
      data-hojin-w4-active={String(props.showHojinWave4)}
      data-shijo-w2-active={String(props.showShijoWave2)}
    >
      {DeckGLComponent && globeViews ? (
        <DeckGLComponent
          views={globeViews}
          viewState={props.viewState}
          onViewStateChange={(params: { viewState: Record<string, number> }) => {
            const vs = params.viewState;
            props.onViewStateChange({
              longitude: Number(vs.longitude ?? 20),
              latitude: Number(vs.latitude ?? 24),
              zoom: Math.max(0.4, Math.min(8, Number(vs.zoom ?? 1.25))),
            });
          }}
          controller={{ doubleClickZoom: true, minZoom: 0.4, maxZoom: 8 }}
          layers={deckLayers}
          style={{ position: 'absolute', inset: '0' }}
        />
      ) : (
        <div className="kh-globe-loading">
          <span>Initializing deck.gl _GlobeView (3D Globe)…</span>
        </div>
      )}

      {basemapState.status === 'error' ? (
        <div className="kh-globe-warn" role="status">
          Self-hosted Natural Earth 50m block unavailable ({basemapState.error}). Zero external tile fallback enforced.
        </div>
      ) : null}

      {hoverInfo ? (
        <div className="kh-tooltip" role="status">
          <strong>{hoverInfo.title}</strong>
          <code>{hoverInfo.meta}</code>
        </div>
      ) : null}
    </div>
  );
}
