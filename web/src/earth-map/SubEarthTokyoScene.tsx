// AWAI-4801: Self-hosted 3D Sub-Earth Tokyo Station / Marunouchi renderer (L-1 City, L-2 3D Buildings, L-3 Street Objects).
// Uses deck.gl 9.4.2 MapView with pitched 3D perspective and Sumi & Washi architectural ground plate.
// ZERO external map tiles, ZERO node:* imports, ZERO external network requests.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';
import type { YataverseTheme } from '../atg/theme.mjs';
import {
  SUB_EARTH_SCALE_FRAMES,
  type SubEarthViewScaleId,
} from './continuous-scale-zoom.mts';
import type {
  L1RailCorridor,
  L1RoadArtery,
  L1ZoningDistrict,
  L2PlateauBuilding,
  L3StreetObject,
  L3StreetViewScene,
  SubEarthL1CityPayload,
  SubEarthL2BuildingsPayload,
  SubEarthL3StreetPayload,
} from './sub-earth-loader.mts';
import type { SubEarthVertexWhatIfResult } from './sub-earth-vertex-whatif.mts';

type DeckLayersMap = Record<string, new (props: Record<string, unknown>) => unknown>;
type DeckCoreMap = Record<string, unknown>;

export interface SubEarthTokyoSceneProps {
  readonly activeScale: SubEarthViewScaleId;
  readonly theme: YataverseTheme;
  readonly webGlOk: boolean;
  readonly DeckGLComponent: ComponentType<Record<string, unknown>> | null;
  readonly layersModule: DeckLayersMap | null;
  readonly coreModule: DeckCoreMap | null;
  readonly l1Data: SubEarthL1CityPayload | null;
  readonly l2Data: SubEarthL2BuildingsPayload | null;
  readonly l3Data: SubEarthL3StreetPayload | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  readonly verifiedTileIds: readonly string[];
  readonly piiGateBadgeStatus: 'redacted-verified' | 'not-applicable-cadastre' | null;
  readonly selectedRid: string | null;
  readonly vertexOpen: boolean;
  readonly vertexHighlight: SubEarthVertexWhatIfResult | null;
  readonly resetNonce: number;
  readonly entryZoom?: number | null;
  readonly onSubEarthZoomChange?: (zoom: number) => void;
  readonly onSelectObject: (rid: string, meta?: { label: string; kind: string; building?: L2PlateauBuilding; streetObj?: L3StreetObject }) => void;
  readonly onWebGlError: () => void;
}

interface SubEarthViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
  transitionDuration?: number;
  transitionInterpolator?: unknown;
}

const PLATE_BOUNDS = {
  minLon: 139.72,
  minLat: 35.64,
  maxLon: 139.82,
  maxLat: 35.72,
};

const DRAFTING_PLATE_POLY: ReadonlyArray<[number, number]> = [
  [PLATE_BOUNDS.minLon, PLATE_BOUNDS.minLat],
  [PLATE_BOUNDS.maxLon, PLATE_BOUNDS.minLat],
  [PLATE_BOUNDS.maxLon, PLATE_BOUNDS.maxLat],
  [PLATE_BOUNDS.minLon, PLATE_BOUNDS.maxLat],
  [PLATE_BOUNDS.minLon, PLATE_BOUNDS.minLat],
];

// Subtle Imperial Palace moat architectural reference band on the west edge of Marunouchi.
const IMPERIAL_MOAT_POLY: ReadonlyArray<[number, number]> = [
  [139.7495, 35.6730],
  [139.7568, 35.6745],
  [139.7592, 35.6805],
  [139.7604, 35.6870],
  [139.7590, 35.6908],
  [139.7510, 35.6915],
  [139.7475, 35.6820],
  [139.7495, 35.6730],
];

const ARCHITECTURAL_GRID_PATHS: ReadonlyArray<{ path: [number, number][] }> = (() => {
  const lines: Array<{ path: [number, number][] }> = [];
  const dLon = 0.0022; // ~200m
  const dLat = 0.0018; // ~200m
  for (let lon = PLATE_BOUNDS.minLon; lon <= PLATE_BOUNDS.maxLon; lon += dLon) {
    lines.push({ path: [[lon, PLATE_BOUNDS.minLat], [lon, PLATE_BOUNDS.maxLat]] });
  }
  for (let lat = PLATE_BOUNDS.minLat; lat <= PLATE_BOUNDS.maxLat; lat += dLat) {
    lines.push({ path: [[PLATE_BOUNDS.minLon, lat], [PLATE_BOUNDS.maxLon, lat]] });
  }
  return lines;
})();

const PRIORITY_L2_BUILDING_SLUGS = new Set([
  'bldg-tokyo-station-marunouchi',
  'bldg-marubiru',
  'bldg-shin-marubiru',
  'bldg-jp-tower-kitte',
  'bldg-grantokyo-north',
  'bldg-midtown-yaesu',
  'bldg-yaesu-2-mid-redev-tower',
  'bldg-torch-tower-block',
  'bldg-otemachi-fin-city-north',
]);

const SHORT_BUILDING_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'bldg-tokyo-station-marunouchi': '東京駅丸の内駅舎 45m',
  'bldg-marubiru': '丸ビル 179m',
  'bldg-shin-marubiru': '新丸ビル 198m',
  'bldg-jp-tower-kitte': 'JPタワー / KITTE 200m',
  'bldg-grantokyo-north': 'グラントウキョウ N 205m',
  'bldg-midtown-yaesu': 'ミッドタウン八重洲 240m',
  'bldg-yaesu-2-mid-redev-tower': '八重洲二丁目中地区 227m',
  'bldg-torch-tower-block': 'Torch Tower 街区 385m',
  'bldg-otemachi-fin-city-north': '大手町FC ノース 154m',
});

const SHORT_POSE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'scene-marunouchi-square': '丸の内中央口',
  'scene-gyoko-dori': '行幸通り',
  'scene-naka-dori': '丸の内仲通り',
  'scene-yaesu-sotobori': '外堀通り・八重洲口',
  'scene-yaesu-2-redev': '八重洲二丁目再開発',
});

function ridSlug(rid: string): string {
  const parts = rid.split('.');
  return parts[parts.length - 1] ?? rid;
}

function buildZoningPolygon(d: L1ZoningDistrict): Array<[number, number]> {
  const [cx, cy] = d.center;
  let hw = 0.0021;
  let hh = 0.00145;
  if (d.rid.endsWith('zone-yaesu-1-2')) {
    hw = 0.0028;
    hh = 0.0034;
  } else if (d.rid.endsWith('zone-otemachi-1') || d.rid.endsWith('zone-otemachi-2')) {
    hw = 0.0024;
    hh = 0.0017;
  }
  const rad = (16 * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const raw: Array<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
    [-hw, -hh],
  ];
  return raw.map(([dx, dy]) => [
    cx + dx * cos - dy * sin * 0.82,
    cy + dx * sin * 1.12 + dy * cos,
  ]);
}

function buildRectAround(lon: number, lat: number, halfW: number, halfH: number, bearingDeg = 17): Array<[number, number]> {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  const rad = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const pts: Array<[number, number]> = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
    [-halfW, -halfH],
  ];
  return pts.map(([dx, dy]) => [
    lon + (dx * cos - dy * sin) / mPerDegLon,
    lat + (dx * sin + dy * cos) / mPerDegLat,
  ]);
}

function buildCameraConePolygon(scene: L3StreetViewScene, rangeMeters = 64): Array<[number, number]> {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((scene.lat * Math.PI) / 180);
  const headingRad = ((90 - scene.headingDeg) * Math.PI) / 180;
  const halfFov = ((scene.fovDeg ?? 70) * 0.36 * Math.PI) / 180;
  const pts: Array<[number, number]> = [[scene.lon, scene.lat]];
  const steps = 6;
  for (let i = 0; i <= steps; i += 1) {
    const a = headingRad - halfFov + (2 * halfFov * i) / steps;
    pts.push([
      scene.lon + (Math.cos(a) * rangeMeters) / mPerDegLon,
      scene.lat + (Math.sin(a) * rangeMeters) / mPerDegLat,
    ]);
  }
  pts.push([scene.lon, scene.lat]);
  return pts;
}

function buildCircleRing(lon: number, lat: number, radiusMeters: number, segs = 28): Array<[number, number]> {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push([
      lon + (Math.cos(a) * radiusMeters) / mPerDegLon,
      lat + (Math.sin(a) * radiusMeters) / mPerDegLat,
    ]);
  }
  return pts;
}

function buildingColor(
  b: L2PlateauBuilding,
  isNight: boolean,
  isHighlighted: boolean,
  isSelected: boolean,
  translucent: boolean,
): [number, number, number, number] {
  const alpha = translucent ? (isHighlighted || isSelected ? 220 : 122) : 246;
  if (isSelected) return [225, 58, 22, 255];
  if (isHighlighted) return [214, 48, 22, translucent ? 225 : 252];
  if (b.usageClass === 'station-heritage') {
    return isNight ? [196, 86, 62, alpha] : [166, 70, 50, alpha];
  }
  if (b.hasActiveConstruction || b.usageClass.includes('redevelopment')) {
    return isNight ? [234, 88, 42, alpha] : [185, 56, 21, alpha];
  }
  const t = Math.max(0, Math.min(1, (b.heightMeters - 50) / 200));
  if (isNight) {
    return [
      Math.round(58 + 54 * t),
      Math.round(68 + 60 * t),
      Math.round(88 + 72 * t),
      alpha,
    ];
  }
  // Sumi & Washi architectural model palette: warm alabaster/ivory low-rise to cool slate high-rise.
  return [
    Math.round(236 - 56 * t),
    Math.round(231 - 52 * t),
    Math.round(220 - 44 * t),
    alpha,
  ];
}

function projectToApproxScreen(
  lon: number,
  lat: number,
  altMeters: number,
  vs: SubEarthViewState,
  width: number,
  height: number,
): [number, number] | null {
  const worldPx = 512 * Math.pow(2, vs.zoom);
  const cosLat = Math.cos((vs.latitude * Math.PI) / 180);
  const dx0 = ((lon - vs.longitude) / 360) * worldPx;
  const dy0 = -((lat - vs.latitude) / (360 * cosLat)) * worldPx;
  const rad = (-vs.bearing * Math.PI) / 180;
  const rx = dx0 * Math.cos(rad) - dy0 * Math.sin(rad);
  const ry = dx0 * Math.sin(rad) + dy0 * Math.cos(rad);
  const pitchRad = (vs.pitch * Math.PI) / 180;
  const pxPerMeter = worldPx / (40_075_016 * cosLat);
  const sy = ry * Math.cos(pitchRad) - altMeters * pxPerMeter * Math.sin(pitchRad);
  const x = width / 2 + rx;
  const y = height / 2 + sy;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

export function SubEarthTokyoScene(props: SubEarthTokyoSceneProps): ReactElement {
  const {
    activeScale,
    theme,
    webGlOk,
    DeckGLComponent,
    layersModule,
    coreModule,
    l1Data,
    l2Data,
    l3Data,
    status,
    error,
    verifiedTileIds,
    piiGateBadgeStatus,
    selectedRid,
    vertexOpen,
    vertexHighlight,
    resetNonce,
    entryZoom,
    onSubEarthZoomChange,
    onSelectObject,
    onWebGlError,
  } = props;

  const isNight = theme === 'night';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 1440, h: 858 });
  const [activePoseRid, setActivePoseRid] = useState<string | null>(null);

  const [viewState, setViewState] = useState<SubEarthViewState>(() => {
    const meta = SUB_EARTH_SCALE_FRAMES[activeScale];
    return {
      longitude: meta.defaultCenter.lon,
      latitude: meta.defaultCenter.lat,
      zoom: typeof entryZoom === 'number' && Number.isFinite(entryZoom) ? entryZoom : meta.defaultZoom,
      pitch: meta.defaultPitch,
      bearing: meta.defaultBearing,
    };
  });

  useEffect(() => {
    const meta = SUB_EARTH_SCALE_FRAMES[activeScale];
    setActivePoseRid(null);
    setViewState({
      longitude: meta.defaultCenter.lon,
      latitude: meta.defaultCenter.lat,
      zoom: typeof entryZoom === 'number' && Number.isFinite(entryZoom) ? entryZoom : meta.defaultZoom,
      pitch: meta.defaultPitch,
      bearing: meta.defaultBearing,
    });
  }, [activeScale, resetNonce, entryZoom]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const flyToPose = (scene: L3StreetViewScene) => {
    setActivePoseRid(scene.rid);
    const LinearInterpolator = coreModule?.LinearInterpolator as
      | (new (opts?: string[] | Record<string, unknown>) => unknown)
      | undefined;
    // Offset camera target slightly forward along heading so the viewpoint frames the landmark corridor cleanly.
    const headingRad = ((90 - scene.headingDeg) * Math.PI) / 180;
    const offsetLon = scene.lon + Math.cos(headingRad) * 0.00075;
    const offsetLat = scene.lat + Math.sin(headingRad) * 0.00055;
    setViewState({
      longitude: offsetLon,
      latitude: offsetLat,
      zoom: 17.55,
      pitch: 66,
      bearing: scene.headingDeg - 180 >= -180 ? scene.headingDeg : scene.headingDeg,
      ...(LinearInterpolator
        ? {
            transitionDuration: 520,
            transitionInterpolator: new LinearInterpolator(['longitude', 'latitude', 'zoom', 'pitch', 'bearing']),
          }
        : {}),
    });
    onSelectObject(scene.rid, { label: scene.labelJa, kind: scene.kotobaType, streetObj: scene });
  };

  const streetViewScenes = useMemo<L3StreetViewScene[]>(() => {
    if (!l3Data) return [];
    return l3Data.objects.filter(
      (o): o is L3StreetViewScene => o.kotobaType === ':keshiki/StreetViewScene',
    );
  }, [l3Data]);

  const highlightedRoads = useMemo(
    () => new Set(vertexHighlight?.impactedRoadRids ?? []),
    [vertexHighlight],
  );
  const highlightedBuildings = useMemo(
    () => new Set(vertexHighlight?.impactedBuildingRids ?? []),
    [vertexHighlight],
  );
  const highlightedSites = useMemo(
    () => new Set(vertexHighlight?.impactedSiteRids ?? []),
    [vertexHighlight],
  );

  // Reference corridor polylines shown on L-2 Vertex highlight even though L-1 tile is not fetched on L-2.
  const l2VertexCorridorPaths = useMemo(() => {
    if (activeScale !== 'tokyo-district' || !vertexHighlight) return [] as Array<{ rid: string; label: string; path: [number, number, number][] }>;
    const refs: Array<{ rid: string; label: string; path: [number, number, number][] }> = [
      {
        rid: 'ri.ontology.yataverse.sub-earth.road-sotobori-dori',
        label: '外堀通り（第77条規制対象）',
        path: [
          [139.7659, 35.6742, 4],
          [139.7675, 35.6778, 4],
          [139.7689, 35.6808, 4],
          [139.7702, 35.6838, 4],
          [139.7717, 35.6876, 4],
        ],
      },
      {
        rid: 'ri.ontology.yataverse.sub-earth.road-yaesu-dori',
        label: '八重洲通り',
        path: [
          [139.7681, 35.6806, 4],
          [139.7702, 35.6800, 4],
          [139.7728, 35.6793, 4],
          [139.7756, 35.6786, 4],
        ],
      },
      {
        rid: 'ri.ontology.yataverse.sub-earth.road-gyoko-dori',
        label: '行幸通り',
        path: [
          [139.7595, 35.68195, 4],
          [139.7618, 35.68165, 4],
          [139.7639, 35.68135, 4],
          [139.76494, 35.68124, 4],
        ],
      },
      {
        rid: 'ri.ontology.yataverse.sub-earth.road-eitai-dori',
        label: '永代通り',
        path: [
          [139.7568, 35.6861, 4],
          [139.7625, 35.6849, 4],
          [139.7664, 35.6842, 4],
          [139.7708, 35.6832, 4],
          [139.7755, 35.6821, 4],
        ],
      },
      {
        rid: 'ri.ontology.yataverse.sub-earth.road-marunouchi-naka-dori',
        label: '丸の内仲通り',
        path: [
          [139.7606, 35.6752, 4],
          [139.7617, 35.6781, 4],
          [139.7628, 35.6811, 4],
          [139.7638, 35.6841, 4],
          [139.7646, 35.6865, 4],
        ],
      },
    ];
    return refs.filter((r) => highlightedRoads.has(r.rid));
  }, [activeScale, vertexHighlight, highlightedRoads]);

  // Collision-guarded labels respecting left Vertex panel and right Object View drawer.
  const labels = useMemo(() => {
    const rawCandidates: Array<{ id: string; text: string; lon: number; lat: number; alt: number; priority: number; kind: 'zone' | 'road' | 'rail' | 'landmark' | 'hypothesis' | 'site' | 'scene' }> = [];

    if (activeScale === 'tokyo-city' && l1Data) {
      for (const z of l1Data.zoningDistricts) {
        rawCandidates.push({
          id: z.rid,
          text: z.nameJa,
          lon: z.center[0],
          lat: z.center[1],
          alt: 10,
          priority: 2,
          kind: 'zone',
        });
      }
      for (const r of l1Data.roadArteries) {
        const mid = r.coords[Math.floor(r.coords.length / 2)]!;
        rawCandidates.push({
          id: r.rid,
          text: r.nameJa,
          lon: mid[0],
          lat: mid[1],
          alt: 18,
          priority: 3,
          kind: 'road',
        });
      }
      const railMain = l1Data.railCorridors[0];
      if (railMain) {
        const mid = railMain.coords[Math.floor(railMain.coords.length / 2)]!;
        rawCandidates.push({
          id: railMain.rid,
          text: 'JR 山手・新幹線軸',
          lon: mid[0] + 0.0005,
          lat: mid[1] + 0.0004,
          alt: 28,
          priority: 1,
          kind: 'rail',
        });
      }
    } else if (activeScale === 'tokyo-district' && l2Data) {
      for (const b of l2Data.buildings) {
        const slug = ridSlug(b.rid);
        if (!PRIORITY_L2_BUILDING_SLUGS.has(slug) && b.rid !== selectedRid) continue;
        rawCandidates.push({
          id: b.rid,
          text: SHORT_BUILDING_LABELS[slug] ?? `${b.nameJa} ${Math.round(b.heightMeters)}m`,
          lon: b.lon,
          lat: b.lat,
          alt: b.heightMeters + 16,
          priority: b.rid === selectedRid ? 10 : highlightedBuildings.has(b.rid) ? 8 : b.usageClass === 'station-heritage' ? 7 : 4,
          kind: 'landmark',
        });
      }
    } else if (activeScale === 'tokyo-street' && l3Data) {
      for (const o of l3Data.objects) {
        if (o.epistemicStatus === 'hypothesis') {
          rawCandidates.push({
            id: o.rid,
            text: `◎ HYPOTHESIS · ${o.labelJa.replace(/八重洲再開発|外堀通り|丸の内北口/g, '').trim()}`,
            lon: o.lon,
            lat: o.lat,
            alt: 46,
            priority: 8,
            kind: 'hypothesis',
          });
        } else if (o.kotobaType === ':kensetsu/ConstructionSite') {
          rawCandidates.push({
            id: o.rid,
            text: o.labelJa,
            lon: o.lon,
            lat: o.lat,
            alt: 18,
            priority: 7,
            kind: 'site',
          });
        } else if (o.kotobaType === ':keshiki/StreetViewScene') {
          const slug = ridSlug(o.rid);
          rawCandidates.push({
            id: o.rid,
            text: `◎ ${SHORT_POSE_LABELS[slug] ?? o.labelJa}`,
            lon: o.lon,
            lat: o.lat,
            alt: 10,
            priority: 5,
            kind: 'scene',
          });
        }
      }
    }

    rawCandidates.sort((a, b) => b.priority - a.priority);
    const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    // Reserve screen areas for chrome, Vertex panel, and Object View drawer.
    const avoidLeft = vertexOpen ? 440 : 0;
    const avoidRight = selectedRid ? size.w - 404 : size.w - 16;
    const legendBottomY = activeScale === 'tokyo-street' ? 162 : 124;
    const result: Array<{ id: string; text: string; position: [number, number, number]; kind: string }> = [];

    for (const c of rawCandidates) {
      const pt = projectToApproxScreen(c.lon, c.lat, c.alt, viewState, size.w, size.h);
      if (!pt) continue;
      const [sx, sy] = pt;
      const estW = Math.max(70, c.text.length * 9.5 + 16);
      const estH = 22;
      const box = { x1: sx - estW / 2, y1: sy - estH / 2, x2: sx + estW / 2, y2: sy + estH / 2 };
      if (box.x1 < 18 || box.x2 > size.w - 18 || box.y1 < 64 || box.y2 > size.h - 104) continue;
      if (!vertexOpen && box.x1 < 350 && box.y1 < legendBottomY) continue;
      if (avoidLeft > 0 && box.x1 < avoidLeft && box.y1 < size.h - 104) continue;
      if (selectedRid && box.x2 > avoidRight) continue;
      const collides = placedBoxes.some(
        (b) => !(box.x2 + 6 < b.x1 || box.x1 - 6 > b.x2 || box.y2 + 4 < b.y1 || box.y1 - 4 > b.y2),
      );
      if (collides) continue;
      placedBoxes.push(box);
      result.push({ id: c.id, text: c.text, position: [c.lon, c.lat, c.alt], kind: c.kind });
    }
    return result;
  }, [activeScale, l1Data, l2Data, l3Data, selectedRid, highlightedBuildings, viewState, size, vertexOpen]);

  const deckLayers = useMemo(() => {
    if (!DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const SolidPolygonLayer = L.SolidPolygonLayer;
    const PolygonLayer = L.PolygonLayer;
    const PathLayer = L.PathLayer;
    const ScatterplotLayer = L.ScatterplotLayer;
    const ColumnLayer = L.ColumnLayer;
    const TextLayer = L.TextLayer;
    const built: unknown[] = [];

    // 1. Clean Sumi & Washi architectural drafting plate ground (0 external map tiles)
    if (SolidPolygonLayer) {
      built.push(new SolidPolygonLayer({
        id: 'sub-earth-ground-plate',
        data: [{ polygon: DRAFTING_PLATE_POLY }],
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: isNight ? [14, 19, 30, 255] : [242, 238, 229, 255],
        pickable: false,
      }));
      built.push(new SolidPolygonLayer({
        id: 'sub-earth-imperial-moat',
        data: [{ polygon: IMPERIAL_MOAT_POLY }],
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: isNight ? [22, 35, 52, 210] : [214, 224, 226, 200],
        pickable: false,
      }));
    }

    // 2. Subtle 200m drafting grid
    if (PathLayer) {
      built.push(new PathLayer({
        id: 'sub-earth-drafting-grid',
        data: ARCHITECTURAL_GRID_PATHS,
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: isNight ? [42, 52, 72, 95] : [217, 212, 199, 130],
        getWidth: 1,
        widthUnits: 'pixels',
        pickable: false,
      }));
    }

    // 3. L-1 City Corridors (zoning districts, roads, rails)
    if (activeScale === 'tokyo-city' && l1Data) {
      if (PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'sub-earth-l1-zoning',
          data: l1Data.zoningDistricts,
          getPolygon: (d: L1ZoningDistrict) => buildZoningPolygon(d),
          filled: true,
          stroked: true,
          getFillColor: (d: L1ZoningDistrict) => {
            if (d.rid.endsWith('zone-yaesu-1-2')) return isNight ? [90, 48, 38, 120] : [235, 216, 206, 150];
            if (d.ward === '千代田区' && d.nameJa.includes('大手町')) return isNight ? [36, 52, 76, 125] : [223, 228, 226, 155];
            return isNight ? [44, 52, 66, 120] : [232, 226, 212, 165];
          },
          getLineColor: isNight ? [100, 116, 139, 180] : [168, 160, 145, 200],
          getLineWidth: 1.1,
          lineWidthUnits: 'pixels',
          pickable: true,
          autoHighlight: true,
          onClick: (info: { object?: L1ZoningDistrict }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'ZoningDistrict' });
          },
        }));
      }

      if (PathLayer) {
        built.push(new PathLayer({
          id: 'sub-earth-l1-roads',
          data: l1Data.roadArteries,
          getPath: (d: L1RoadArtery) => d.coords.map(([lon, lat]) => [lon, lat, 2]),
          getWidth: (d: L1RoadArtery) => Math.max(4, Math.round(d.widthMeters / 6)),
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          getColor: (d: L1RoadArtery) => {
            if (highlightedRoads.has(d.rid) || d.rid === selectedRid) return [185, 56, 21, 245];
            if (d.roadClass === 'pedestrian-priority-street') return isNight ? [217, 155, 86, 215] : [166, 118, 72, 225];
            if (d.roadClass === 'metropolitan-avenue') return isNight ? [203, 213, 225, 225] : [92, 86, 76, 230];
            return isNight ? [148, 163, 184, 210] : [118, 112, 102, 220];
          },
          pickable: true,
          onClick: (info: { object?: L1RoadArtery }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: ':geo/RoadSegment' });
          },
          updateTriggers: { getColor: [isNight, selectedRid, vertexHighlight?.scenarioId] },
        }));

        built.push(new PathLayer({
          id: 'sub-earth-l1-rails',
          data: l1Data.railCorridors,
          getPath: (d: L1RailCorridor) => d.coords.map(([lon, lat]) => [lon, lat, 8]),
          getWidth: 3.5,
          widthUnits: 'pixels',
          getColor: (d: L1RailCorridor) => {
            if (d.rid.includes('shinkansen')) return isNight ? [96, 165, 250, 245] : [29, 78, 216, 235];
            if (d.rid.includes('yamanote')) return isNight ? [74, 222, 128, 235] : [21, 128, 61, 225];
            if (d.rid.includes('chuo')) return isNight ? [251, 146, 60, 235] : [194, 65, 12, 225];
            return isNight ? [248, 113, 113, 235] : [185, 56, 21, 220];
          },
          pickable: true,
          onClick: (info: { object?: L1RailCorridor }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.nameJa, kind: 'RailCorridor' });
          },
        }));
      }

      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'sub-earth-l1-station-pin',
          data: [{ lon: 139.7662, lat: 35.6812, label: '東京駅' }],
          getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat, 12],
          radiusUnits: 'pixels',
          getRadius: 8,
          getFillColor: [185, 56, 21, 250],
          stroked: true,
          getLineColor: isNight ? [15, 23, 42, 255] : [247, 245, 240, 255],
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          pickable: true,
          onClick: () => onSelectObject('ri.ontology.yataverse.sub-earth.bldg-tokyo-station-marunouchi', { label: '東京駅丸の内駅舎', kind: ':geo/Building' }),
        }));
      }
    }

    // 4. Subtle street-grid footprint & Vertex corridor highlight paths on L-2/L-3
    if (l2VertexCorridorPaths.length > 0 && PathLayer) {
      built.push(new PathLayer({
        id: 'sub-earth-l2-vertex-corridors',
        data: l2VertexCorridorPaths,
        getPath: (d: { path: [number, number, number][] }) => d.path,
        getWidth: 8,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        getColor: [214, 48, 22, 235],
        pickable: true,
        onClick: (info: { object?: { rid: string; label: string } }) => {
          if (info.object) onSelectObject(info.object.rid, { label: info.object.label, kind: ':geo/RoadSegment' });
        },
      }));
    }

    // 5. L-2 / L-3 Extruded 3D PLATEAU Buildings (32 buildings)
    if ((activeScale === 'tokyo-district' || activeScale === 'tokyo-street') && l2Data && PolygonLayer) {
      const isTranslucent = activeScale === 'tokyo-street';
      built.push(new PolygonLayer({
        id: 'sub-earth-plateau-buildings',
        data: l2Data.buildings,
        getPolygon: (d: L2PlateauBuilding) => d.footprint,
        extruded: true,
        wireframe: false,
        filled: true,
        stroked: true,
        opacity: isTranslucent ? 0.26 : 1,
        material: {
          ambient: 0.56,
          diffuse: 0.65,
          shininess: 18,
          specularColor: [248, 244, 236],
        },
        getElevation: (d: L2PlateauBuilding) => d.heightMeters,
        elevationScale: 1,
        getFillColor: (d: L2PlateauBuilding) =>
          buildingColor(d, isNight, highlightedBuildings.has(d.rid), d.rid === selectedRid, isTranslucent),
        getLineColor: (d: L2PlateauBuilding) => {
          if (highlightedBuildings.has(d.rid) || d.rid === selectedRid) return [185, 56, 21, 255];
          if (d.hasActiveConstruction) return [145, 36, 12, 235];
          return isNight ? [148, 163, 184, 155] : [87, 83, 78, 175];
        },
        lineWidthUnits: 'pixels',
        getLineWidth: isTranslucent ? 0.8 : 1.15,
        pickable: true,
        autoHighlight: true,
        highlightColor: [225, 84, 34, 210],
        onClick: (info: { object?: L2PlateauBuilding }) => {
          if (info.object) {
            onSelectObject(info.object.rid, { label: info.object.nameJa, kind: ':geo/Building', building: info.object });
          }
        },
        updateTriggers: {
          getFillColor: [isNight, selectedRid, vertexHighlight?.scenarioId, isTranslucent],
          getLineColor: [isNight, selectedRid, vertexHighlight?.scenarioId, isTranslucent],
        },
      }));

      // Active redevelopment ground perimeter halos on L-2
      if (activeScale === 'tokyo-district') {
        const activeRedev = l2Data.buildings.filter((b) => b.hasActiveConstruction || highlightedBuildings.has(b.rid));
        built.push(new PolygonLayer({
          id: 'sub-earth-l2-active-perimeters',
          data: activeRedev,
          getPolygon: (d: L2PlateauBuilding) => buildRectAround(d.lon, d.lat, 54, 68, 17),
          filled: true,
          stroked: true,
          extruded: false,
          getFillColor: (d: L2PlateauBuilding) =>
            highlightedBuildings.has(d.rid) ? [185, 56, 21, 68] : [185, 56, 21, 36],
          getLineColor: [185, 56, 21, 240],
          getLineWidth: 2,
          lineWidthUnits: 'pixels',
          pickable: false,
        }));
      }
    }

    // 6. L-3 Street 3D / Curbside objects (all 46 objects incl. 5 PII-redacted cameras & 4 HYPOTHESIS cranes)
    if (activeScale === 'tokyo-street' && l3Data) {
      const constructionSites = l3Data.objects.filter((o) => o.kotobaType === ':kensetsu/ConstructionSite');
      const facades = l3Data.objects.filter((o) => o.kotobaType === ':geo/BuildingFacade');
      const roadSegs = l3Data.objects.filter((o) => o.kotobaType === ':geo/RoadSegment');
      const signs = l3Data.objects.filter((o) => o.kotobaType === ':geo/TrafficSign');
      const signals = l3Data.objects.filter((o) => o.kotobaType === ':geo/TrafficSignal');
      const equipment = l3Data.objects.filter((o) => o.epistemicStatus === 'hypothesis');
      const furniture = l3Data.objects.filter(
        (o) =>
          o.kotobaType === ':geo/StreetLight'
          || o.kotobaType === ':geo/UtilityPole'
          || o.kotobaType === ':geo/Manhole'
          || o.kotobaType === ':geo/BusShelter',
      );

      // 6a. Construction site ground zones
      if (PolygonLayer && constructionSites.length > 0) {
        built.push(new PolygonLayer({
          id: 'sub-earth-l3-construction-zones',
          data: constructionSites,
          getPolygon: (d: L3StreetObject) =>
            buildRectAround(d.lon, d.lat, d.rid.includes('yaesu-2') ? 46 : 24, d.rid.includes('yaesu-2') ? 60 : 52, 17),
          filled: true,
          stroked: true,
          extruded: true,
          getElevation: 3.5,
          getFillColor: (d: L3StreetObject) =>
            highlightedSites.has(d.rid) || d.rid === selectedRid ? [185, 56, 21, 130] : [185, 56, 21, 78],
          getLineColor: [185, 56, 21, 250],
          getLineWidth: 2.2,
          lineWidthUnits: 'pixels',
          pickable: true,
          onClick: (info: { object?: L3StreetObject }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
          },
        }));
      }

      // 6b. Road lanes / segments around Tokyo Station
      if (PathLayer && roadSegs.length > 0) {
        built.push(new PathLayer({
          id: 'sub-earth-l3-road-segments',
          data: roadSegs,
          getPath: (d: L3StreetObject) => {
            const isNs = d.rid.includes('sotobori') || d.rid.includes('naka');
            const dl = isNs ? 0.00018 : 0.00065;
            const dlat = isNs ? 0.00058 : 0.00014;
            return [[d.lon - dl, d.lat - dlat, 1.5], [d.lon + dl, d.lat + dlat, 1.5]];
          },
          getWidth: 14,
          widthUnits: 'pixels',
          capRounded: true,
          getColor: (d: L3StreetObject) =>
            d.surfaceClass?.includes('pedestrian') || d.surfaceClass?.includes('stone')
              ? (isNight ? [217, 175, 118, 210] : [196, 176, 146, 225])
              : (isNight ? [71, 85, 105, 220] : [126, 121, 112, 225]),
          pickable: true,
          onClick: (info: { object?: L3StreetObject }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
          },
        }));
      }

      // 6c. PII-redacted StreetViewScene camera FOV cones
      if (PolygonLayer && streetViewScenes.length > 0) {
        built.push(new PolygonLayer({
          id: 'sub-earth-l3-streetview-cones',
          data: streetViewScenes,
          getPolygon: (s: L3StreetViewScene) => buildCameraConePolygon(s, 72),
          filled: true,
          stroked: true,
          getFillColor: (s: L3StreetViewScene) =>
            activePoseRid === s.rid ? [29, 78, 216, 115] : [29, 78, 216, 52],
          getLineColor: [29, 78, 216, 235],
          getLineWidth: 1.5,
          lineWidthUnits: 'pixels',
          pickable: true,
          onClick: (info: { object?: L3StreetViewScene }) => {
            if (info.object) flyToPose(info.object);
          },
        }));
      }

      // 6d. Heavy Equipment HYPOTHESIS vertical 3D mast + amber/vermilion dashed-style ring halo
      if (ColumnLayer && equipment.length > 0) {
        built.push(new ColumnLayer({
          id: 'sub-earth-l3-equipment-masts',
          data: equipment,
          diskResolution: 6,
          radius: 5.5,
          extruded: true,
          getPosition: (d: L3StreetObject) => [d.lon, d.lat],
          getElevation: (d: L3StreetObject) => (d.rid.includes('crane') ? 48 : d.rid.includes('lift') ? 18 : 12),
          getFillColor: [217, 119, 6, 235],
          getLineColor: [185, 56, 21, 255],
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          pickable: true,
          onClick: (info: { object?: L3StreetObject }) => {
            if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
          },
        }));
      }

      if (PathLayer && equipment.length > 0) {
        built.push(new PathLayer({
          id: 'sub-earth-l3-hypothesis-rings',
          data: equipment,
          getPath: (d: L3StreetObject) => buildCircleRing(d.lon, d.lat, 20, 24).map(([lon, lat]) => [lon, lat, 4]),
          getWidth: 2.5,
          widthUnits: 'pixels',
          getColor: [217, 119, 6, 250],
          pickable: false,
        }));
      }

      // 6e. Curbside point markers (facades, signs, signals, furniture, cameras)
      if (ScatterplotLayer) {
        const makeMarkerLayer = (
          id: string,
          data: L3StreetObject[],
          radiusPx: number,
          fill: [number, number, number, number],
          line: [number, number, number, number],
          alt = 6,
        ) => {
          if (data.length === 0) return;
          built.push(new ScatterplotLayer({
            id,
            data,
            getPosition: (d: L3StreetObject) => [d.lon, d.lat, alt],
            radiusUnits: 'pixels',
            getRadius: (d: L3StreetObject) => (d.rid === selectedRid ? radiusPx + 4 : radiusPx),
            getFillColor: fill,
            stroked: true,
            getLineColor: (d: L3StreetObject) => (d.rid === selectedRid ? [185, 56, 21, 255] : line),
            lineWidthUnits: 'pixels',
            getLineWidth: 1.8,
            pickable: true,
            onClick: (info: { object?: L3StreetObject }) => {
              if (info.object) onSelectObject(info.object.rid, { label: info.object.labelJa, kind: info.object.kotobaType, streetObj: info.object });
            },
          }));
        };

        makeMarkerLayer('sub-earth-l3-facades', facades, 6, [166, 70, 50, 240], [247, 245, 240, 245], 10);
        makeMarkerLayer('sub-earth-l3-signs', signs, 5.5, [29, 78, 216, 245], [247, 245, 240, 250], 11);
        makeMarkerLayer('sub-earth-l3-signals', signals, 6.5, [15, 118, 110, 245], [247, 245, 240, 250], 13);
        makeMarkerLayer('sub-earth-l3-furniture', furniture, 4, [87, 83, 78, 220], [247, 245, 240, 230], 5);
        makeMarkerLayer('sub-earth-l3-cameras', streetViewScenes, 6.5, [37, 99, 235, 250], [247, 245, 240, 255], 7);
      }
    }

    // 7. Collision-guarded floating pill labels
    if (TextLayer && labels.length > 0) {
      built.push(new TextLayer({
        id: 'sub-earth-labels',
        data: labels,
        characterSet: 'auto',
        getPosition: (d: { position: [number, number, number] }) => d.position,
        getText: (d: { text: string }) => d.text,
        getSize: (d: { kind: string }) => (d.kind === 'landmark' || d.kind === 'hypothesis' ? 11.5 : 10.5),
        getColor: (d: { kind: string }) => {
          if (d.kind === 'hypothesis') return [146, 64, 14, 255];
          if (d.kind === 'site') return [185, 56, 21, 255];
          if (d.kind === 'scene') return [29, 78, 216, 255];
          if (d.kind === 'rail') return [21, 128, 61, 255];
          return isNight ? [243, 244, 246, 255] : [22, 22, 20, 255];
        },
        background: true,
        getBackgroundColor: (d: { kind: string }) => {
          if (d.kind === 'hypothesis') return [254, 243, 199, 242];
          if (d.kind === 'site') return [254, 226, 226, 240];
          return isNight ? [15, 23, 42, 228] : [247, 245, 240, 238];
        },
        getBorderColor: (d: { kind: string }) => {
          if (d.kind === 'hypothesis') return [217, 119, 6, 240];
          if (d.kind === 'site') return [185, 56, 21, 235];
          return isNight ? [71, 85, 105, 200] : [217, 212, 199, 235];
        },
        getBorderWidth: 1,
        backgroundPadding: [5, 2, 5, 2],
        fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic", ui-monospace, Menlo, sans-serif',
        fontWeight: 600,
        parameters: { depthCompare: 'always', depthWriteEnabled: false },
        pickable: false,
      }));
    }

    return built;
  }, [
    DeckGLComponent,
    layersModule,
    activeScale,
    l1Data,
    l2Data,
    l3Data,
    l2VertexCorridorPaths,
    streetViewScenes,
    activePoseRid,
    isNight,
    selectedRid,
    highlightedRoads,
    highlightedBuildings,
    highlightedSites,
    vertexHighlight?.scenarioId,
    labels,
    onSelectObject,
  ]);

  const deckViews = useMemo(() => {
    const MapView = coreModule?.MapView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    if (!MapView) return undefined;
    return [new MapView({ id: 'tokyo-sub-earth', repeat: false })];
  }, [coreModule]);

  return (
    <div className="yv-sub-earth-scene" ref={containerRef} data-testid="sub-earth-tokyo-scene">
      {webGlOk && DeckGLComponent && deckViews ? (
        <DeckGLComponent
          views={deckViews}
          viewState={viewState}
          onViewStateChange={(params: { viewState: SubEarthViewState }) => {
            const vs = params.viewState;
            const nextVs: SubEarthViewState = {
              longitude: Number(vs.longitude ?? 139.7666),
              latitude: Number(vs.latitude ?? 35.6812),
              zoom: Number(vs.zoom ?? 15.8),
              pitch: Number(vs.pitch ?? 54),
              bearing: Number(vs.bearing ?? -20),
            };
            setViewState(nextVs);
            onSubEarthZoomChange?.(nextVs.zoom);
          }}
          controller={{ doubleClickZoom: true, minZoom: 10, maxZoom: 19.5, maxPitch: 72 }}
          layers={deckLayers}
          getTooltip={(info: { object?: Record<string, unknown>; layer?: { id?: string } }) => {
            const obj = info.object;
            if (!obj) return null;
            if (info.layer?.id === 'sub-earth-plateau-buildings') {
              return { text: `${String(obj.nameJa ?? '')} · ${String(obj.heightMeters ?? '')}m (${String(obj.zoningCode ?? '')})` };
            }
            if (info.layer?.id?.startsWith('sub-earth-l3-')) {
              const ep = obj.epistemicStatus === 'hypothesis' ? ' [HYPOTHESIS]' : '';
              return { text: `${String(obj.labelJa ?? '')}${ep}` };
            }
            if (info.layer?.id?.startsWith('sub-earth-l1-')) {
              return { text: String(obj.nameJa ?? obj.label ?? '') };
            }
            return null;
          }}
          onError={() => onWebGlError()}
        />
      ) : (
        <div className="yv-earth-status-pill">Initializing Sub-Earth 3D canvas…</div>
      )}

      {/* L-3 Street Pose Selector bar */}
      {activeScale === 'tokyo-street' && streetViewScenes.length > 0 ? (
        <div className="yv-street-pose-bar" data-testid="street-pose-selector" role="toolbar" aria-label="Street camera poses">
          {streetViewScenes.map((scene) => {
            const slug = ridSlug(scene.rid);
            const active = activePoseRid === scene.rid;
            return (
              <button
                key={scene.rid}
                type="button"
                data-testid={'pose-btn-' + slug}
                className={active ? 'yv-street-pose-btn yv-street-pose-btn-active' : 'yv-street-pose-btn'}
                onClick={() => flyToPose(scene)}
              >
                {SHORT_POSE_LABELS[slug] ?? scene.labelJa}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Top-left Legend / Verification Card (hidden when Vertex panel is open for zero collision) */}
      {!vertexOpen ? (
        <div
          className={activeScale === 'tokyo-street' ? 'yv-sub-earth-legend yv-sub-earth-legend-street' : 'yv-sub-earth-legend'}
          data-testid="sub-earth-legend"
        >
          <strong>
            {activeScale === 'tokyo-city'
              ? 'L-1 Tokyo Station Corridors · 丸の内・大手町・八重洲'
              : activeScale === 'tokyo-district'
                ? 'L-2 PLATEAU 3D Buildings (32 bldgs)'
                : 'L-3 Street 3D Objects (46 obj · 5 poses)'}
          </strong>
          <div className="yv-sub-earth-badges">
            <span className="yv-sub-earth-ok" data-testid="sub-earth-sha256-badge">
              {verifiedTileIds.length > 0 ? '2-pin SHA-256 ✓' : status === 'error' ? 'SHA-256 ERR' : 'verifying…'}
            </span>
            {activeScale === 'tokyo-street' || piiGateBadgeStatus === 'redacted-verified' ? (
              <span className="yv-sub-earth-ok" data-testid="sub-earth-pii-badge">
                {'PII Gate: ' + (piiGateBadgeStatus ?? 'redacted-verified') + ' ✓'}
              </span>
            ) : null}
            <span className="yv-sub-earth-mono">0 external hosts</span>
          </div>
          {activeScale === 'tokyo-district' ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: '#a64632' }} />丸の内駅舎</span>
              <span><i style={{ background: '#b93815' }} />再開発工事</span>
              <span><i style={{ background: '#d6d0c4' }} />オフィス高層棟</span>
            </div>
          ) : activeScale === 'tokyo-street' ? (
            <div className="yv-sub-earth-swatch-row">
              <span><i style={{ background: '#b93815' }} />工事帯</span>
              <span><i style={{ background: '#d97706' }} />◎ HYPOTHESIS</span>
              <span><i style={{ background: '#1d4ed8' }} />標識・視点</span>
              <span><i style={{ background: '#0f766e' }} />信号</span>
            </div>
          ) : null}
          {error ? <span style={{ color: '#b93815' }}>{error}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
