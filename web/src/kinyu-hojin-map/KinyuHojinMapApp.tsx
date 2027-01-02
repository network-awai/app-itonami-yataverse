// AWAI-4715 + AWAI-5212: Interactive Yataverse Financial, Corporate & Payment Rails 3D Globe
// (/ontology/kinyu-hojin-map) in AWAI-4700 Sumi & Washi Scientific Monograph x
// Living Research Notebook design system.
// Default projection: deck.gl _GlobeView (globe-3d) with instant tabs for 2D Map / Vertex Graph / Object View.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { readStoredTheme, writeStoredTheme, type YataverseTheme } from '../atg/theme.mts';
import { parseEarthMapProjection } from '../earth-map/projection-mode.mts';
import type { GlobeViewCamera } from './globe-labels.mts';
import { KinyuHojinGlobe3D, type GlobeOverlaySelection } from './KinyuHojinGlobe3D.js';
import { getHydratedWaveOverlays20261229 } from './overlays-loader.mts';
import {
  EPISTEMIC_META,
  EPISTEMIC_STATUSES,
  KINYU_HOJIN_MAP_DATA,
  MAP_LAYER_IDS,
  MAP_LAYER_META,
  WORLD_GEOMETRY,
  objectRidForArc,
  objectRidForPoint,
  type AuditDisposition,
  type EpistemicStatus,
  type FoundryViewMode,
  type KinyuHojinMapArc,
  type KinyuHojinMapDataset,
  type KinyuHojinMapPoint,
  type MapLayerId,
  type MapRegion,
  type MurakumoHypothesisRecord,
} from './map-data.mts';
import {
  CLIENT_SQL_PRESETS,
  MAP_HEIGHT,
  MAP_WIDTH,
  buildArcSvgPath,
  buildGraticulePaths,
  computeDisplayPositions,
  filterMapDataset,
  labelPriorityForPoint,
  macroBubbleRadius,
  octagonPath,
  projectNaturalEarth,
  runClientMapSql,
  selectNonOverlappingLabels,
  type ClientSqlResult,
} from './map-logic.mts';

type Selection =
  | { kind: 'point'; item: KinyuHojinMapPoint }
  | { kind: 'arc'; item: KinyuHojinMapArc }
  | { kind: 'overlay'; item: GlobeOverlaySelection }
  | null;

type InspectorTab = 'selected' | 'unmapped' | 'provenance';
type HypFilter = 'contextual' | 'caveats' | 'track1' | 'track2' | 'all';
type TimeAxisMode = 'unified' | 'physical' | 'ledger';

interface Camera {
  cx: number;
  cy: number;
  zoom: number;
}

const DEFAULT_CAMERA: Camera = { cx: MAP_WIDTH / 2, cy: MAP_HEIGHT / 2, zoom: 1 };
const DEFAULT_GLOBE_CAMERA: GlobeViewCamera = { longitude: 22, latitude: 24, zoom: 1.42 };

const GLOBE_REGION_CAMERAS: Readonly<Record<'world' | 'americas' | 'emea' | 'apac' | 'mir', GlobeViewCamera>> = {
  world: DEFAULT_GLOBE_CAMERA,
  americas: { longitude: -84, latitude: 22, zoom: 1.85 },
  emea: { longitude: 14, latitude: 46, zoom: 2.35 },
  apac: { longitude: 122, latitude: 22, zoom: 1.95 },
  mir: { longitude: 37.6, latitude: 55.7, zoom: 2.9 },
};

function parseInitialViewMode(): FoundryViewMode {
  if (typeof window === 'undefined') return 'globe-3d';
  const params = new URLSearchParams(window.location.search);
  const rawView = (params.get('view') ?? '').trim().toLowerCase();
  if (rawView === 'vertex') return 'vertex';
  if (rawView === 'object-view' || rawView === 'object') return 'object-view';
  const proj = parseEarthMapProjection(window.location.search, window.location.hash);
  return proj === '2d' ? 'map' : 'globe-3d';
}

const REGION_CAMERAS: Readonly<Record<'world' | 'americas' | 'emea' | 'apac' | 'mir', Camera>> = {
  world: DEFAULT_CAMERA,
  americas: { cx: 300, cy: 265, zoom: 1.9 },
  emea: { cx: 615, cy: 205, zoom: 2.35 },
  apac: { cx: 880, cy: 280, zoom: 2.15 },
  mir: { cx: 690, cy: 135, zoom: 2.9 },
};

function clampCamera(cam: Camera): Camera {
  const zoom = Math.max(0.85, Math.min(8, cam.zoom));
  const halfW = MAP_WIDTH / (2 * zoom);
  const halfH = MAP_HEIGHT / (2 * zoom);
  const cx = Math.max(halfW * 0.25, Math.min(MAP_WIDTH - halfW * 0.25, cam.cx));
  const cy = Math.max(halfH * 0.25, Math.min(MAP_HEIGHT - halfH * 0.25, cam.cy));
  return { cx, cy, zoom };
}

function fmtPct(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—';
  return (ratio * 100).toFixed(1) + '%';
}

function fmtNum(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US');
}

function badgeClass(status: EpistemicStatus): string {
  if (status === 'sanctioned-blocked') return 'kh-tag kh-tag-shu';
  if (status === 'observed-primary') return 'kh-tag kh-tag-ok';
  if (status === 'blocked-license') return 'kh-tag kh-tag-plum';
  if (status === 'hypothesis') return 'kh-tag kh-tag-warn';
  return 'kh-tag';
}

export function KinyuHojinMapApp() {
  const [theme, setTheme] = useState<YataverseTheme>(() => readStoredTheme());
  const [dataset, setDataset] = useState<KinyuHojinMapDataset>(KINYU_HOJIN_MAP_DATA);
  const [viewMode, setViewMode] = useState<FoundryViewMode>(() => parseInitialViewMode());
  const [globeCamera, setGlobeCamera] = useState<GlobeViewCamera>(DEFAULT_GLOBE_CAMERA);
  const [showHojinWave4, setShowHojinWave4] = useState(true);
  const [showShijoWave2, setShowShijoWave2] = useState(true);
  const [timeAxisMode, setTimeAxisMode] = useState<TimeAxisMode>('unified');
  const [webGlFallbackUsed, setWebGlFallbackUsed] = useState(false);
  const overlays20261229 = useMemo(() => getHydratedWaveOverlays20261229(), []);
  const [activeLayers, setActiveLayers] = useState<Set<MapLayerId>>(() => new Set(MAP_LAYER_IDS));
  const [epistemicFilter, setEpistemicFilter] = useState<EpistemicStatus | 'all'>('all');
  const [requiresOwnerOnly, setRequiresOwnerOnly] = useState(false);
  const [dispositionFilter, setDispositionFilter] = useState<AuditDisposition | 'all'>('all');
  const [regionFilter, setRegionFilter] = useState<MapRegion | 'all'>('all');
  const [searchText, setSearchText] = useState('');
  const [camera, setCamera] = useState<Camera>(DEFAULT_CAMERA);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; cx: number; cy: number; rectW: number; rectH: number } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [hovered, setHovered] = useState<Selection>(null);
  const [selected, setSelected] = useState<Selection>(() => {
    const mir = KINYU_HOJIN_MAP_DATA.points.find((p: KinyuHojinMapPoint) => p.id === 'payrail:mir');
    return mir ? { kind: 'point', item: mir } : null;
  });
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('selected');
  const [hypFilter, setHypFilter] = useState<HypFilter>('contextual');

  // [02] Collapsible Client SQL Cell state
  const [sqlOpen, setSqlOpen] = useState(true);
  const [sqlText, setSqlText] = useState(CLIENT_SQL_PRESETS[2]!.sql);
  const [sqlResult, setSqlResult] = useState<ClientSqlResult | null>(null);
  const [sqlFilterApplied, setSqlFilterApplied] = useState(false);

  useEffect(() => {
    writeStoredTheme(theme);
  }, [theme]);

  // Refresh from live Worker endpoint when hosted on Worker HTTP (falls back seamlessly to bundled verified snapshot).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/ontology/v1/kinyu-hojin-map', { headers: { accept: 'application/json' } });
        if (!res.ok) return;
        const json = await res.json() as { schemaVersion?: string; datasetSha256?: string };
        if (!cancelled && json.schemaVersion === 'kinyu-hojin-map-data/v1' && json.datasetSha256 !== dataset.datasetSha256) {
          setDataset(json as unknown as KinyuHojinMapDataset);
        }
      } catch {
        // Offline / static preview uses bundled KINYU_HOJIN_MAP_DATA.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ⌘J / Ctrl+J toggles [02] Client SQL drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setSqlOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const graticule = useMemo(() => buildGraticulePaths(), []);

  const filtered = useMemo(
    () =>
      filterMapDataset(dataset, {
        activeLayers,
        epistemicFilter,
        requiresOwnerOnly,
        dispositionFilter,
        regionFilter,
        searchText,
        sqlMatchedPointIds: sqlFilterApplied && sqlResult?.ok ? sqlResult.matchedPointIds : null,
        sqlMatchedArcIds: sqlFilterApplied && sqlResult?.ok ? sqlResult.matchedArcIds : null,
      }),
    [dataset, activeLayers, epistemicFilter, requiresOwnerOnly, dispositionFilter, regionFilter, searchText, sqlFilterApplied, sqlResult],
  );

  const positions = useMemo(
    () => computeDisplayPositions(filtered.points, camera.zoom),
    [filtered.points, camera.zoom],
  );

  const placedLabels = useMemo(() => {
    const selectedId = selected?.kind === 'point' ? selected.item.id : null;
    const candidates = filtered.points
      .filter((pt) => pt.layer !== 'sovereign-macro' || pt.id === selectedId)
      .map((pt) => {
        const pos = positions.get(pt.id) ?? projectNaturalEarth(pt.lon, pt.lat);
        return {
          id: pt.id,
          text: pt.name,
          shortText: pt.shortLabel,
          x: pos.x,
          y: pos.y,
          layer: pt.layer,
          sanctionedBlocked: pt.sanctionedBlocked,
          selected: pt.id === selectedId,
          priority: labelPriorityForPoint(pt),
        };
      });
    return selectNonOverlappingLabels(candidates, camera.zoom);
  }, [filtered.points, positions, selected, camera.zoom]);

  const toggleLayer = useCallback((id: MapLayerId) => {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const runSql = useCallback(
    (query: string, applyToMap = false) => {
      const res = runClientMapSql(dataset, query);
      setSqlResult(res);
      if (applyToMap && res.ok) setSqlFilterApplied(true);
      else if (!res.ok) setSqlFilterApplied(false);
    },
    [dataset],
  );

  const jumpToRegion = useCallback((key: keyof typeof REGION_CAMERAS) => {
    setCamera(REGION_CAMERAS[key]);
    setGlobeCamera(GLOBE_REGION_CAMERAS[key]);
    if (key === 'mir') {
      const mir = dataset.points.find((p) => p.id === 'payrail:mir');
      if (mir) {
        setSelected({ kind: 'point', item: mir });
        setInspectorTab('selected');
      }
      setActiveLayers((prev) => {
        const next = new Set(prev);
        next.add('payment-rails');
        next.add('multihop-corridors');
        return next;
      });
    }
  }, [dataset.points]);

  const onWheel = useCallback((e: ReactWheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setCamera((prev) => clampCamera({ ...prev, zoom: prev.zoom * factor }));
  }, []);

  const onPointerDown = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest?.('[data-map-interactive="true"]')) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragRef.current = { x: e.clientX, y: e.clientY, cx: camera.cx, cy: camera.cy, rectW: rect.width, rectH: rect.height };
  }, [camera]);

  const onPointerMove = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const vbW = MAP_WIDTH / camera.zoom;
    const vbH = MAP_HEIGHT / camera.zoom;
    const dx = ((e.clientX - d.x) / Math.max(1, d.rectW)) * vbW;
    const dy = ((e.clientY - d.y) / Math.max(1, d.rectH)) * vbH;
    setCamera((prev) => clampCamera({ ...prev, cx: d.cx - dx, cy: d.cy - dy }));
  }, [camera.zoom]);

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDragging(false);
  }, []);

  const viewBox = useMemo(() => {
    const w = MAP_WIDTH / camera.zoom;
    const h = MAP_HEIGHT / camera.zoom;
    return `${(camera.cx - w / 2).toFixed(1)} ${(camera.cy - h / 2).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`;
  }, [camera]);

  const contextualHypotheses = useMemo((): readonly MurakumoHypothesisRecord[] => {
    const all = dataset.hypotheses;
    if (hypFilter === 'all') return all;
    if (hypFilter === 'caveats') return all.filter((h) => Boolean(h.manualReviewNote));
    if (hypFilter === 'track1') return all.filter((h) => h.id.startsWith('t1-w2:'));
    if (hypFilter === 'track2') return all.filter((h) => h.id.startsWith('t2-w3:'));
    if (!selected) return all.slice(0, 8);
    const hits: MurakumoHypothesisRecord[] = [];
    const seen = new Set<string>();
    const add = (h: MurakumoHypothesisRecord) => {
      if (!seen.has(h.id)) {
        seen.add(h.id);
        hits.push(h);
      }
    };
    if (selected.kind === 'point') {
      const pt = selected.item;
      const bareId = pt.id.includes(':') ? pt.id.slice(pt.id.indexOf(':') + 1) : pt.id;
      const lowerName = pt.name.toLowerCase();
      for (const h of all) {
        if (pt.sanctionedBlocked && (h.subjectId === 'scheme:mir' || h.subjectId === 'mir' || h.subjectId === 'chain3-mir-blocked')) add(h);
        if (h.subjectId === pt.id || h.subjectId === bareId || h.subjectId === pt.layer) add(h);
        if (h.subjectId === `country:${pt.countryIso3}`) add(h);
        if (pt.layer === 'mic-exchanges' && h.id.startsWith('t2-w3:exchange-') && lowerName.includes(h.subjectId.split('-')[0]!.toLowerCase())) add(h);
      }
    } else if (selected.kind === 'arc') {
      const arc = selected.item;
      for (const h of all) {
        if (h.subjectId === arc.chainId || h.subjectId === 'multihop-corridors') add(h);
        if (arc.epistemicStatus === 'sanctioned-blocked' && (h.subjectId === 'scheme:mir' || h.subjectId === 'mir')) add(h);
      }
    } else if (selected.kind === 'overlay') {
      for (const h of all) {
        if (selected.item.kind === 'hojin' && (h.subjectId === 'listed-nonprofits' || h.subjectId === 'mic-exchanges')) add(h);
        if (selected.item.kind === 'shijo-venue' && h.subjectId === 'mic-exchanges') add(h);
      }
    }
    for (const h of all) {
      if (h.subjectId === 'global-map-overview') add(h);
    }
    return hits.length > 0 ? hits : all.slice(0, 6);
  }, [dataset.hypotheses, selected, hypFilter]);

  const hypCounts = useMemo(() => {
    let caveats = 0;
    let track1 = 0;
    let track2 = 0;
    for (const h of dataset.hypotheses) {
      if (h.manualReviewNote) caveats += 1;
      if (h.id.startsWith('t1-w2:')) track1 += 1;
      else if (h.id.startsWith('t2-w3:')) track2 += 1;
    }
    return { total: dataset.hypotheses.length, caveats, track1, track2 };
  }, [dataset.hypotheses]);

  const selectedArcIdsForPoint = useMemo(() => {
    if (selected?.kind !== 'point') return new Set<string>();
    const ptId = selected.item.id;
    const ids = new Set<string>();
    for (const arc of dataset.arcs) {
      if (arc.fromPointId === ptId || arc.toPointId === ptId) ids.add(arc.id);
      else if (ptId === 'payrail:mir' && arc.epistemicStatus === 'sanctioned-blocked') ids.add(arc.id);
    }
    return ids;
  }, [dataset.arcs, selected]);

  const vertexLayout = useMemo(() => {
    const corridors = filtered.arcs.filter((a) => a.hops >= 2);
    const activeArcs = corridors.length > 0 ? corridors : filtered.arcs;
    const maxHops = Math.max(2, ...activeArcs.map((a) => Math.max(1, a.nodeSequence.length - 1)));
    const width = 1120;
    const rowH = 38;
    const topPad = 48;
    const height = Math.max(340, topPad + activeArcs.length * rowH + 34);
    const colW = (width - 140) / maxHops;
    const rows = activeArcs.map((arc, rowIdx) => {
      const y = topPad + rowIdx * rowH;
      const nodes = arc.nodeSequence.map((nodeId, colIdx) => ({
        nodeId,
        x: 70 + colIdx * colW,
        y,
      }));
      return { arc, y, nodes };
    });
    return { width, height, colW, maxHops, rows };
  }, [filtered.arcs]);

  const sameCountryNeighbors = useMemo(() => {
    if (selected?.kind !== 'point') return [] as KinyuHojinMapPoint[];
    const iso = selected.item.countryIso3;
    return dataset.points.filter((p) => p.countryIso3 === iso && p.id !== selected.item.id).slice(0, 12);
  }, [dataset.points, selected]);

  const strokeScale = 1 / Math.sqrt(Math.max(0.85, camera.zoom));

  const baseMapLayer = useMemo(
    () => (
      <>
        <path d={graticule.framePath} fill="var(--kh-ocean)" stroke="var(--kh-coast)" strokeWidth={1 * strokeScale} />
        {graticule.parallels.map((d, i) => (
          <path key={`p-${i}`} d={d} fill="none" stroke="var(--kh-grat)" strokeWidth={0.6 * strokeScale} />
        ))}
        {graticule.meridians.map((d, i) => (
          <path key={`m-${i}`} d={d} fill="none" stroke="var(--kh-grat)" strokeWidth={0.6 * strokeScale} />
        ))}
        {WORLD_GEOMETRY.landPaths.map((d: string, i: number) => (
          <path key={`l-${i}`} d={d} fill="var(--kh-land)" stroke="var(--kh-coast)" strokeWidth={0.65 * strokeScale} />
        ))}
        {WORLD_GEOMETRY.borderPaths.map((d: string, i: number) => (
          <path key={`b-${i}`} d={d} fill="none" stroke="var(--kh-border)" strokeWidth={0.45 * strokeScale} />
        ))}
      </>
    ),
    [graticule, strokeScale],
  );

  const handleRowClick = (table: 'map_points' | 'map_arcs' | 'map_unmapped', row: Record<string, unknown>) => {
    const id = String(row.id ?? '');
    if (table === 'map_points') {
      const pt = dataset.points.find((p) => p.id === id);
      if (pt) {
        setSelected({ kind: 'point', item: pt });
        setInspectorTab('selected');
        const pos = projectNaturalEarth(pt.lon, pt.lat);
        setCamera((prev) => clampCamera({ cx: pos.x, cy: pos.y, zoom: Math.max(prev.zoom, 2.2) }));
      }
    } else if (table === 'map_arcs') {
      const arc = dataset.arcs.find((a) => a.id === id);
      if (arc) {
        setSelected({ kind: 'arc', item: arc });
        setInspectorTab('selected');
      }
    } else {
      setInspectorTab('unmapped');
    }
  };

  return (
    <div className="kh-shell" data-theme={theme} data-testid="kinyu-hojin-map-app">
      <header className="kh-masthead">
        <div className="kh-masthead-inner">
          <a className="kh-brand" href="/">Yataverse</a>
          <span className="kh-crumb">/ontology/kinyu-hojin-map · codex:AWAI-5212</span>
          <nav className="kh-nav" aria-label="Yataverse navigation">
            <a href="/">Home</a>
            <a href="/ontology/viewer?preset=catalog-bridges">Observatory</a>
            <a href="/ontology/position-map">Position Map</a>
            <a href="/wiki">Wiki</a>
            <a href="/ontology/workbench">Workbench</a>
            <a href="/ontology/v1/kinyu-hojin-map">JSON</a>
            <a href="/ontology/kinyu-hojin-map?format=svg">SVG</a>
            <a href="/ontology/kinyu-hojin-map?format=html">Monograph</a>
            <button
              type="button"
              className="kh-theme-btn"
              data-testid="kh-theme-toggle"
              aria-label="Toggle Paper and Night Ink theme"
              onClick={() => setTheme((prev) => (prev === 'paper' ? 'night' : 'paper'))}
            >
              {theme === 'paper' ? 'Paper' : 'Night'}
            </button>
          </nav>
        </div>
      </header>

      <main className="kh-main">
        {/* [01] Title, KPI Strip, Layer/Epistemic Controls & Interactive World Map */}
        <section className="kh-cell" aria-label="World map and controls">
          <div className="kh-cell-idx">[01]</div>
          <div>
            <div className="kh-title-row">
              <div>
                <p className="kh-kicker">AWAI-5212 · Sumi &amp; Washi Cartographic Monograph · 3D _GlobeView Default · Self-Hosted Yataverse /ipfs/ (Natural Earth 50m CC0)</p>
                <h1 className="kh-h1">金融・法人・決済 世界オントロジー地図</h1>
                <p className="kh-subtitle">Global Financial, Corporate (Wave 4), Market (Shijo Wave 2), Payment Rails (120 orgs) &amp; Multi-Hop Atlas · 3D Globe / 2D Map / Vertex / Object View</p>
              </div>
              <div className="kh-prov-strip">
                <span className="kh-tag kh-tag-ok">defaultProjection=globe-3d</span>
                <span className="kh-tag kh-tag-ok">externalMapApiUsed=false</span>
                <span className="kh-tag kh-tag-ok">commercialOkOnly=true</span>
                <span className="kh-tag kh-tag-ok">Wave 4 + Shijo W2 merged</span>
                {dataset.provenance.hojinWave4 ? (
                  <span className="kh-tag kh-tag-ok">GeoNames {(dataset.provenance.hojinWave4.geonamesFullMatchRate * 100).toFixed(2)}% ({fmtNum(dataset.provenance.hojinWave4.geonamesSampleSize)})</span>
                ) : null}
                <span className="kh-tag kh-tag-ok">b2BackedOnly=true</span>
                <span className="kh-tag">r2Used=false</span>
                <span className="kh-tag">0 DO</span>
                <span className="kh-tag">base:{dataset.provenance.baseMapBlockCid.slice(0, 10)}…</span>
                <span className="kh-tag">sha256:{dataset.datasetSha256.slice(0, 10)}…</span>
                <span className="kh-tag">Data != Authority</span>
              </div>
            </div>

            <div className="kh-kpi-grid" aria-label="Coverage metrics">
              <div className="kh-kpi">
                <span className="kh-kpi-label">Hojin Wave 4 Overlay</span>
                <strong className="kh-kpi-val">
                  {dataset.provenance.hojinWave4 ? `${fmtNum(dataset.provenance.hojinWave4.totalPoints)} pts / ${dataset.provenance.hojinWave4.arcsCount} arcs` : fmtPct(dataset.provenance.wave13gaMeasuredRatio)}
                </strong>
                <span className="kh-kpi-sub">
                  {dataset.provenance.hojinWave4
                    ? `FIRDS ${fmtNum(dataset.provenance.hojinWave4.esmaFirdsPacked)} · CRA ${fmtNum(dataset.provenance.hojinWave4.craCollected)}/${fmtNum(dataset.provenance.hojinWave4.craDenominator)} · ACNC ${fmtNum(dataset.provenance.hojinWave4.acncCollected)} · MultiHop ${fmtNum(dataset.provenance.hojinWave4.multiHopNodesPacked)}/${fmtNum(dataset.provenance.hojinWave4.multiHopEdgesPacked)}`
                    : `${fmtNum(dataset.provenance.wave13gaMeasuredCollected)} / ${fmtNum(dataset.provenance.wave13gaMeasuredOfficial)} rows`}
                </span>
              </div>
              <div className="kh-kpi">
                <span className="kh-kpi-label">Shijo Wave 2 Overlay</span>
                <strong className="kh-kpi-val" data-testid="kh-kpi-shijo">
                  {dataset.provenance.shijoWave2 ? `${dataset.provenance.shijoWave2.venuesCount}v / ${dataset.provenance.shijoWave2.countriesMapped}c / ${dataset.provenance.shijoWave2.arcsCount}a` : '—'}
                </strong>
                <span className="kh-kpi-sub">
                  {dataset.provenance.shijoWave2
                    ? `WSS ${fmtNum(dataset.provenance.shijoWave2.wssTicksTotal)} ticks / ${fmtNum(dataset.provenance.shijoWave2.wssValidIntervals)} valid-int · Graph ${fmtNum(dataset.provenance.shijoWave2.marketGraphNodes)}/${fmtNum(dataset.provenance.shijoWave2.marketGraphEdges)}`
                    : 'Market Graph & WSS pending'}
                </span>
              </div>
              <div className="kh-kpi">
                <span className="kh-kpi-label">Core Kinyu-Kessai Layer</span>
                <strong className="kh-kpi-val" data-testid="kh-kpi-mapped">
                  {filtered.deltas.pointsShown} / {dataset.kpis.mappedPointsTotal}
                </strong>
                <span className="kh-kpi-sub">
                  {dataset.provenance.track1Wave2
                    ? `${dataset.provenance.track1Wave2.countriesMapped}/${dataset.provenance.track1Wave2.countriesTotal}c · ${dataset.provenance.track1Wave2.centralBanksMapped}/${dataset.provenance.track1Wave2.centralBanksTotal}CB · ${fmtNum(dataset.provenance.track1Wave2.venuesMapped)} MIC`
                    : 'city & country-centroid coords (0 fabricated)'}
                </span>
              </div>
              <div className="kh-kpi">
                <span className="kh-kpi-label">Payment Rails</span>
                <strong className="kh-kpi-val">{dataset.kpis.paymentRailsCount} orgs</strong>
                <span className="kh-kpi-sub">
                  {dataset.provenance.track1Wave2
                    ? `${dataset.provenance.track1Wave2.paymentOrgsObservedPrimary} obs · ${dataset.provenance.track1Wave2.paymentOrgsHypothesis} hyp · ${dataset.provenance.track1Wave2.paymentOrgsUnverified} unv · `
                    : `${dataset.kpis.paymentRailsUnverifiedCount} unverified · `}
                  <span style={{ color: 'var(--kh-shu)', fontWeight: 700 }}>{dataset.kpis.paymentRailsSanctionedCount} Mir blocked</span>
                </span>
              </div>
              <button
                type="button"
                className="kh-kpi kh-kpi-clickable"
                data-testid="kh-unmapped-badge"
                onClick={() => setInspectorTab('unmapped')}
              >
                <span className="kh-kpi-label">座標未確定 / Unmapped</span>
                <strong className="kh-kpi-val">{dataset.kpis.unmappedRecordsTotal} groups</strong>
                <span className="kh-kpi-sub">
                  {fmtNum(dataset.kpis.unmappedEntityCountSum)} entities pending geocode/gate →
                </span>
              </button>
            </div>

            <div className="kh-lod-time-bar" aria-label="Scale-gated LOD and unified time axis">
              <div className="kh-lod-group">
                <span className="kh-control-label">Scale LOD</span>
                <span className="kh-tag kh-tag-ok" data-testid="kh-lod-active">L0 Earth Surface (Active)</span>
                <span className="kh-tag">L1–L4 Deferred · 0 celestial compute</span>
                <a className="kh-lod-link" href="/ontology/map?scale=earth-moon">Open L1–L4 →</a>
              </div>
              {dataset.provenance.shijoWave2 ? (
                <div className="kh-time-group" data-testid="kh-time-axis-bar">
                  <span className="kh-control-label">Time Axis</span>
                  <button type="button" className="kh-pill" aria-pressed={timeAxisMode === 'unified'} onClick={() => setTimeAxisMode('unified')}>Physical × Ledger</button>
                  <button type="button" className="kh-pill" aria-pressed={timeAxisMode === 'physical'} onClick={() => setTimeAxisMode('physical')}>WSS Physical</button>
                  <button type="button" className="kh-pill" aria-pressed={timeAxisMode === 'ledger'} onClick={() => setTimeAxisMode('ledger')}>Ledger</button>
                  <code className="kh-time-readout">
                    {timeAxisMode === 'physical'
                      ? `${dataset.provenance.shijoWave2.timeAxis.physicalStartUtc.slice(0, 19)}Z .. ${dataset.provenance.shijoWave2.timeAxis.physicalEndUtc.slice(11, 19)}Z (CB:${dataset.provenance.shijoWave2.wssCoinbaseTicks} + KR:${dataset.provenance.shijoWave2.wssKrakenTicks})`
                      : timeAxisMode === 'ledger'
                        ? `observedAt=${dataset.provenance.shijoWave2.timeAxis.ledgerObservedAtUtc}`
                        : `valid-intervals=${dataset.provenance.shijoWave2.wssValidIntervals} · ${dataset.provenance.shijoWave2.wssTicksTotal} ticks · 2026-12-29 07:20:35Z → 07:30:25Z`}
                  </code>
                </div>
              ) : null}
            </div>

            <div className="kh-controls-panel" aria-label="Map layer and epistemic filters">
              <div className="kh-control-row">
                <span className="kh-control-label">2026-12-29 Overlays</span>
                <button
                  type="button"
                  className="kh-layer-btn"
                  data-testid="kh-overlay-hojin-w4"
                  aria-pressed={showHojinWave4}
                  onClick={() => setShowHojinWave4((v) => !v)}
                >
                  <span className="kh-swatch" style={{ background: 'var(--kh-cobalt)' }} />
                  <span>Hojin Wave 4</span>
                  <span style={{ color: 'var(--kh-gutter)', fontFamily: 'var(--kh-mono)', fontSize: '0.68rem' }}>(1,568 pts · 53 arcs)</span>
                </button>
                <button
                  type="button"
                  className="kh-layer-btn"
                  data-testid="kh-overlay-shijo-w2"
                  aria-pressed={showShijoWave2}
                  onClick={() => setShowShijoWave2((v) => !v)}
                >
                  <span className="kh-swatch kh-swatch-diamond" style={{ background: 'var(--kh-shu)' }} />
                  <span>Shijo Wave 2</span>
                  <span style={{ color: 'var(--kh-gutter)', fontFamily: 'var(--kh-mono)', fontSize: '0.68rem' }}>(23v · 31c · 8 arcs)</span>
                </button>
                <span className="kh-control-label" style={{ marginLeft: '0.5rem' }}>Core Layers</span>
                {MAP_LAYER_META.map((layer) => {
                  const on = activeLayers.has(layer.id);
                  const count = layer.id === 'multihop-corridors'
                    ? dataset.kpis.arcsTotal
                    : dataset.kpis.mappedPointsByLayer[layer.id];
                  const swatchClass =
                    layer.shape === 'square' ? 'kh-swatch kh-swatch-square'
                      : layer.shape === 'diamond' ? 'kh-swatch kh-swatch-diamond'
                        : layer.shape === 'arc' ? 'kh-swatch kh-swatch-arc'
                          : 'kh-swatch';
                  return (
                    <button
                      key={layer.id}
                      type="button"
                      className="kh-layer-btn"
                      data-testid={`kh-layer-${layer.id}`}
                      aria-pressed={on}
                      onClick={() => toggleLayer(layer.id)}
                    >
                      <span className={swatchClass} style={{ background: layer.color }} />
                      <span>{layer.labelEn}</span>
                      <span style={{ color: 'var(--kh-gutter)', fontFamily: 'var(--kh-mono)', fontSize: '0.68rem' }}>({count})</span>
                    </button>
                  );
                })}
              </div>

              <div className="kh-control-row">
                <span className="kh-control-label">Epistemic</span>
                <button
                  type="button"
                  className="kh-pill"
                  aria-pressed={epistemicFilter === 'all'}
                  onClick={() => setEpistemicFilter('all')}
                >
                  All
                </button>
                {EPISTEMIC_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    className="kh-pill"
                    data-testid={`kh-epistemic-${st}`}
                    aria-pressed={epistemicFilter === st}
                    onClick={() => setEpistemicFilter(st)}
                  >
                    {st} ({dataset.kpis.epistemicCounts[st]})
                  </button>
                ))}
                <button
                  type="button"
                  className="kh-pill"
                  data-testid="kh-owner-gate-toggle"
                  aria-pressed={requiresOwnerOnly}
                  onClick={() => setRequiresOwnerOnly((v) => !v)}
                >
                  requiresOwner: true ({dataset.kpis.requiresOwnerCount})
                </button>
              </div>

              <div className="kh-control-row">
                <span className="kh-control-label">Audit</span>
                <select
                  aria-label="Exchange and registry disposition filter"
                  className="kh-select"
                  value={dispositionFilter}
                  onChange={(e) => setDispositionFilter(e.target.value as AuditDisposition | 'all')}
                >
                  <option value="all">disposition: all</option>
                  <option value="admitted">admitted</option>
                  <option value="rejected">rejected</option>
                  <option value="owner-gate">owner-gate</option>
                  <option value="reference-only">reference-only</option>
                </select>
                <select
                  aria-label="Region filter"
                  className="kh-select"
                  value={regionFilter}
                  onChange={(e) => setRegionFilter(e.target.value as MapRegion | 'all')}
                >
                  <option value="all">region: all</option>
                  <option value="americas">americas</option>
                  <option value="emea">emea</option>
                  <option value="apac">apac</option>
                  <option value="global">global</option>
                </select>
                <input
                  type="search"
                  className="kh-search"
                  aria-label="Filter map entities"
                  placeholder="Search MIC, country, rail, LEI..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                <span className="kh-control-label" style={{ marginLeft: 'auto' }}>Focus</span>
                <button type="button" className="kh-btn-hair" onClick={() => jumpToRegion('world')}>World</button>
                <button type="button" className="kh-btn-hair" onClick={() => jumpToRegion('americas')}>Americas</button>
                <button type="button" className="kh-btn-hair" onClick={() => jumpToRegion('emea')}>EMEA</button>
                <button type="button" className="kh-btn-hair" onClick={() => jumpToRegion('apac')}>APAC</button>
                <button type="button" className="kh-btn-hair" onClick={() => jumpToRegion('mir')}>Mir Trace</button>
              </div>
            </div>

            <div className="kh-view-bar" aria-label="Foundry compatible view switcher">
              <div className="kh-view-tabs" role="group" aria-label="View mode">
                <button
                  type="button"
                  className="kh-view-tab"
                  data-testid="kh-view-globe-3d"
                  aria-pressed={viewMode === 'globe-3d'}
                  onClick={() => setViewMode('globe-3d')}
                >
                  3D Globe (Default)
                </button>
                <button
                  type="button"
                  className="kh-view-tab"
                  data-testid="kh-view-map"
                  aria-pressed={viewMode === 'map'}
                  onClick={() => setViewMode('map')}
                >
                  2D Map
                </button>
                <button
                  type="button"
                  className="kh-view-tab"
                  data-testid="kh-view-vertex"
                  aria-pressed={viewMode === 'vertex'}
                  onClick={() => setViewMode('vertex')}
                >
                  Vertex Graph ({filtered.arcs.length})
                </button>
                <button
                  type="button"
                  className="kh-view-tab"
                  data-testid="kh-view-object"
                  aria-pressed={viewMode === 'object-view'}
                  onClick={() => setViewMode('object-view')}
                >
                  Object View
                </button>
              </div>
              <span className="kh-muted" style={{ fontFamily: 'var(--kh-mono)', fontSize: '0.71rem' }}>
                Self-hosted geometry: <code>/ipfs/{dataset.provenance.baseMapBlockCid.slice(0, 14)}…</code> · 0 external tile APIs
              </span>
            </div>

            {viewMode === 'globe-3d' ? (
              <div className="kh-map-plate">
                <div className="kh-map-toolbar" aria-label="3D Globe zoom controls">
                  <button type="button" className="kh-zoom-btn" aria-label="Zoom in globe" onClick={() => setGlobeCamera((c) => ({ ...c, zoom: Math.min(8, +(c.zoom + 0.45).toFixed(2)) }))}>+</button>
                  <button type="button" className="kh-zoom-btn" aria-label="Zoom out globe" onClick={() => setGlobeCamera((c) => ({ ...c, zoom: Math.max(0.4, +(c.zoom - 0.45).toFixed(2)) }))}>−</button>
                  <button type="button" className="kh-zoom-btn" onClick={() => setGlobeCamera(DEFAULT_GLOBE_CAMERA)}>Reset</button>
                  <span style={{ fontFamily: 'var(--kh-mono)', fontSize: '0.68rem', color: 'var(--kh-muted)', minWidth: 34, textAlign: 'right' }}>
                    z{globeCamera.zoom.toFixed(1)}
                  </span>
                </div>
                {webGlFallbackUsed ? (
                  <div className="kh-globe-warn" role="status">
                    WebGL unavailable — switched to 2D Natural Earth SVG fallback.
                  </div>
                ) : null}
                <KinyuHojinGlobe3D
                  theme={theme}
                  points={filtered.points}
                  arcs={filtered.arcs}
                  overlays={overlays20261229}
                  showHojinWave4={showHojinWave4}
                  showShijoWave2={showShijoWave2}
                  selectedPointId={selected?.kind === 'point' ? selected.item.id : null}
                  selectedArcId={selected?.kind === 'arc' ? selected.item.id : null}
                  viewState={globeCamera}
                  onViewStateChange={setGlobeCamera}
                  onSelectPoint={(pt) => { setSelected({ kind: 'point', item: pt }); setInspectorTab('selected'); }}
                  onSelectArc={(arc) => { setSelected({ kind: 'arc', item: arc }); setInspectorTab('selected'); }}
                  onSelectOverlay={(ov) => { setSelected({ kind: 'overlay', item: ov }); setInspectorTab('selected'); }}
                  onWebGlUnavailable={() => { setWebGlFallbackUsed(true); setViewMode('map'); }}
                  baseMapCid={dataset.provenance.baseMapBlockCid}
                />
                <div className="kh-legend">
                  <div className="kh-legend-items">
                    <span>● Hojin W4 Issuers / Nonprofits (cobalt / teal)</span>
                    <span>◆ Shijo W2 Venues (vermilion / ochre / teal)</span>
                    <span>■ Central Banks (viridian)</span>
                    <span>• Payment Rails (teal / gray unv)</span>
                    <span style={{ color: 'var(--kh-shu)', fontWeight: 700 }}>⬣✕ Mir sanctioned-blocked</span>
                    <span>⌒ Great-circle arcs (Hojin 53 · Shijo 8 · Corridors 33)</span>
                  </div>
                  <span>Drag to rotate · Wheel to zoom · deck.gl _GlobeView · commercial-OK only</span>
                </div>
              </div>
            ) : null}

            {viewMode === 'map' ? (
            <div className="kh-map-plate">
              <div className="kh-map-toolbar" aria-label="Map zoom controls">
                <button type="button" className="kh-zoom-btn" aria-label="Zoom in" onClick={() => setCamera((c) => clampCamera({ ...c, zoom: c.zoom * 1.3 }))}>+</button>
                <button type="button" className="kh-zoom-btn" aria-label="Zoom out" onClick={() => setCamera((c) => clampCamera({ ...c, zoom: c.zoom / 1.3 }))}>−</button>
                <button type="button" className="kh-zoom-btn" onClick={() => setCamera(DEFAULT_CAMERA)}>Reset</button>
                <span style={{ fontFamily: 'var(--kh-mono)', fontSize: '0.68rem', color: 'var(--kh-muted)', minWidth: 34, textAlign: 'right' }}>
                  {camera.zoom.toFixed(1)}×
                </span>
              </div>

              <svg
                ref={svgRef}
                className={dragging ? 'kh-map-svg kh-dragging' : 'kh-map-svg'}
                viewBox={viewBox}
                role="img"
                aria-label="Interactive Natural Earth world map of financial, corporate, and payment rails ontologies"
                onWheel={onWheel}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onPointerLeave={endDrag}
              >
                <defs>
                  <pattern id="kh-mir-hatch" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                    <line x1="0" y1="0" x2="0" y2="5" stroke="var(--kh-shu)" strokeWidth="1.5" />
                  </pattern>
                </defs>

                {baseMapLayer}

                {/* Sovereign Debt & Macro proportional bubbles */}
                {filtered.points
                  .filter((pt) => pt.layer === 'sovereign-macro')
                  .map((pt) => {
                    const pos = positions.get(pt.id) ?? projectNaturalEarth(pt.lon, pt.lat);
                    const isCountry = pt.subkind === 'country-macro';
                    const r = isCountry
                      ? Math.max(2.6, Math.min(6.4, 2.2 + Math.log10((pt.collectedRows ?? 1) + 1) * 2.1)) * strokeScale
                      : macroBubbleRadius(pt) * strokeScale;
                    const isSel = selected?.kind === 'point' && selected.item.id === pt.id;
                    return (
                      <g
                        key={pt.id}
                        data-map-interactive="true"
                        tabIndex={0}
                        role="button"
                        aria-label={`${pt.name} (${pt.epistemicStatus})`}
                        style={{ cursor: 'pointer' }}
                        onMouseEnter={() => setHovered({ kind: 'point', item: pt })}
                        onMouseLeave={() => setHovered(null)}
                        onClick={() => { setSelected({ kind: 'point', item: pt }); setInspectorTab('selected'); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected({ kind: 'point', item: pt }); setInspectorTab('selected'); } }}
                      >
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r={r}
                          fill="var(--kh-ochre-tint)"
                          stroke={isSel ? 'var(--kh-ink)' : 'var(--kh-ochre)'}
                          strokeOpacity={isSel ? 1 : isCountry ? 0.58 : 0.9}
                          strokeWidth={(isSel ? 2.1 : isCountry ? 0.7 : 1.15) * strokeScale}
                        />
                        {!isCountry ? <circle cx={pos.x} cy={pos.y} r={2.2 * strokeScale} fill="var(--kh-ochre)" /> : null}
                      </g>
                    );
                  })}

                {/* Multi-hop corridors (4–5 hop arcs & cross-border rail edges) */}
                {filtered.arcs.map((arc, idx) => {
                  const f = projectNaturalEarth(arc.fromLon, arc.fromLat);
                  const t = projectNaturalEarth(arc.toLon, arc.toLat);
                  const curve = buildArcSvgPath(f, t, ((idx % 5) - 2) * 8);
                  const isBlocked = arc.epistemicStatus === 'sanctioned-blocked';
                  const isUnverified = arc.epistemicStatus === 'unverified' || !arc.resolved;
                  const isSel = (selected?.kind === 'arc' && selected.item.id === arc.id) || selectedArcIdsForPoint.has(arc.id);
                  const stroke = isBlocked ? 'var(--kh-shu)' : isUnverified ? 'var(--kh-gutter)' : 'var(--kh-shu)';
                  const dash = isBlocked ? `${5 * strokeScale} ${3 * strokeScale}` : isUnverified ? `${3 * strokeScale} ${3 * strokeScale}` : undefined;
                  return (
                    <g
                      key={arc.id}
                      data-map-interactive="true"
                      tabIndex={0}
                      role="button"
                      aria-label={`Corridor ${arc.label} (${arc.epistemicStatus})`}
                      style={{ cursor: 'pointer' }}
                      onMouseEnter={() => setHovered({ kind: 'arc', item: arc })}
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => { setSelected({ kind: 'arc', item: arc }); setInspectorTab('selected'); }}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected({ kind: 'arc', item: arc }); setInspectorTab('selected'); } }}
                    >
                      <path
                        d={curve.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={9 * strokeScale}
                      />
                      <path
                        d={curve.d}
                        fill="none"
                        stroke={stroke}
                        strokeOpacity={isSel ? 1 : isBlocked ? 0.92 : isUnverified ? 0.55 : 0.44}
                        strokeWidth={(isSel ? 2.4 : isBlocked ? 1.85 : 1.1) * strokeScale}
                        strokeDasharray={dash}
                      />
                      {isBlocked ? (
                        <g stroke="var(--kh-shu)" strokeWidth={1.9 * strokeScale}>
                          <line x1={curve.midX - 5 * strokeScale} y1={curve.midY - 5 * strokeScale} x2={curve.midX + 5 * strokeScale} y2={curve.midY + 5 * strokeScale} />
                          <line x1={curve.midX + 5 * strokeScale} y1={curve.midY - 5 * strokeScale} x2={curve.midX - 5 * strokeScale} y2={curve.midY + 5 * strokeScale} />
                        </g>
                      ) : null}
                    </g>
                  );
                })}

                {/* Point markers (non-macro) */}
                {filtered.points
                  .filter((pt) => pt.layer !== 'sovereign-macro')
                  .map((pt) => {
                    const pos = positions.get(pt.id) ?? projectNaturalEarth(pt.lon, pt.lat);
                    const isSel = selected?.kind === 'point' && selected.item.id === pt.id;
                    const commonProps = {
                      'data-map-interactive': 'true',
                      'data-point-id': pt.id,
                      tabIndex: 0,
                      role: 'button',
                      'aria-label': `${pt.name} — ${pt.layer}, ${pt.epistemicStatus}`,
                      style: { cursor: 'pointer' },
                      onMouseEnter: () => setHovered({ kind: 'point', item: pt }),
                      onMouseLeave: () => setHovered(null),
                      onClick: () => { setSelected({ kind: 'point', item: pt }); setInspectorTab('selected'); },
                      onKeyDown: (e: React.KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelected({ kind: 'point', item: pt });
                          setInspectorTab('selected');
                        }
                      },
                    };
                    if (pt.sanctionedBlocked) {
                      const r = (isSel ? 11.5 : 9.5) * strokeScale;
                      return (
                        <g key={pt.id} {...commonProps}>
                          <path d={octagonPath(pos.x, pos.y, r)} fill="url(#kh-mir-hatch)" stroke="var(--kh-shu)" strokeWidth={1.9 * strokeScale} />
                          <g stroke="var(--kh-ink)" strokeWidth={1.5 * strokeScale}>
                            <line x1={pos.x - 4 * strokeScale} y1={pos.y - 4 * strokeScale} x2={pos.x + 4 * strokeScale} y2={pos.y + 4 * strokeScale} />
                            <line x1={pos.x + 4 * strokeScale} y1={pos.y - 4 * strokeScale} x2={pos.x - 4 * strokeScale} y2={pos.y + 4 * strokeScale} />
                          </g>
                        </g>
                      );
                    }
                    if (pt.layer === 'mic-exchanges') {
                      const isCluster = pt.subkind === 'mic-venue-cluster';
                      const s = (isSel ? 6.4 : isCluster ? 2.9 : 5.0) * strokeScale;
                      const fill = pt.disposition === 'rejected' ? 'var(--kh-shu)' : 'var(--kh-plum)';
                      return (
                        <g key={pt.id} {...commonProps}>
                          <polygon
                            points={`${pos.x},${pos.y - s} ${pos.x + s},${pos.y} ${pos.x},${pos.y + s} ${pos.x - s},${pos.y}`}
                            fill={fill}
                            fillOpacity={isSel ? 1 : isCluster ? 0.74 : 1}
                            stroke={isSel ? 'var(--kh-ink)' : 'var(--kh-paper)'}
                            strokeWidth={(isSel ? 1.8 : isCluster ? 0.55 : 0.9) * strokeScale}
                          />
                        </g>
                      );
                    }
                    if (pt.layer === 'central-banks') {
                      const isWd = pt.subkind === 'central-bank-wikidata';
                      const half = (isSel ? 5 : isWd ? 2.3 : 3.8) * strokeScale;
                      return (
                        <g key={pt.id} {...commonProps}>
                          <rect
                            x={pos.x - half}
                            y={pos.y - half}
                            width={half * 2}
                            height={half * 2}
                            fill="var(--kh-viridian)"
                            fillOpacity={isSel ? 1 : isWd ? 0.78 : 1}
                            stroke={isSel ? 'var(--kh-ink)' : 'var(--kh-paper)'}
                            strokeWidth={(isSel ? 1.8 : isWd ? 0.5 : 0.9) * strokeScale}
                          />
                        </g>
                      );
                    }
                    if (pt.layer === 'listed-nonprofits') {
                      const isSampled = pt.subkind === 'listed-issuer' || pt.subkind === 'nonprofit-entity';
                      return (
                        <g key={pt.id} {...commonProps}>
                          <circle
                            cx={pos.x}
                            cy={pos.y}
                            r={(isSel ? 6.1 : isSampled ? 2.5 : 4.4) * strokeScale}
                            fill="var(--kh-cobalt)"
                            fillOpacity={isSel ? 1 : isSampled ? 0.82 : 1}
                            stroke={isSel ? 'var(--kh-ink)' : 'var(--kh-paper)'}
                            strokeWidth={(isSel ? 1.8 : isSampled ? 0.5 : 0.9) * strokeScale}
                          />
                        </g>
                      );
                    }
                    return (
                      <g key={pt.id} {...commonProps}>
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r={(isSel ? 4.8 : 2.9) * strokeScale}
                          fill={pt.epistemicStatus === 'unverified' ? 'var(--kh-gutter)' : 'var(--kh-teal)'}
                          stroke={isSel ? 'var(--kh-ink)' : 'var(--kh-paper)'}
                          strokeWidth={(isSel ? 1.6 : 0.65) * strokeScale}
                        />
                      </g>
                    );
                  })}

                {/* Collision-culled monospace labels */}
                {placedLabels.map((lbl) => (
                  <text
                    key={`lbl-${lbl.id}`}
                    x={lbl.x}
                    y={lbl.y}
                    fontFamily="ui-monospace, Menlo, monospace"
                    fontSize={8.5 * strokeScale}
                    fill="var(--kh-ink)"
                    stroke="var(--kh-paper)"
                    strokeWidth={2.5 * strokeScale}
                    paintOrder="stroke"
                    style={{ pointerEvents: 'none' }}
                  >
                    {lbl.text}
                  </text>
                ))}
              </svg>

              {hovered ? (
                <div className="kh-tooltip" role="status">
                  {hovered.kind === 'point' ? (
                    <>
                      <strong>{hovered.item.name}</strong>
                      <code>
                        {hovered.item.layer} · {hovered.item.countryIso3} · {hovered.item.coordPrecision} · {hovered.item.epistemicStatus}
                      </code>
                    </>
                  ) : hovered.kind === 'arc' ? (
                    <>
                      <strong>{hovered.item.label}</strong>
                      <code>
                        {hovered.item.hops} hops · {hovered.item.resolved ? 'resolved' : 'blocked'} · {hovered.item.epistemicStatus}
                      </code>
                    </>
                  ) : null}
                </div>
              ) : null}

              <div className="kh-legend">
                <div className="kh-legend-items">
                  <span>● Listed/Nonprofit (cobalt)</span>
                  <span>◆ MIC admitted (plum) / rejected (vermilion)</span>
                  <span>■ Central Bank (viridian)</span>
                  <span>• Payment Rail (teal / gray unverified)</span>
                  <span style={{ color: 'var(--kh-shu)', fontWeight: 700 }}>⬣✕ Mir sanctioned-blocked</span>
                  <span>○ Macro bubble (log10 rows)</span>
                  <span>— / - - 4–5 hop arcs</span>
                </div>
                <span>Drag to pan · Wheel to zoom · Screen-space dispersion preserves true lat/lon</span>
              </div>
            </div>
            ) : null}

            {viewMode === 'vertex' ? (
              <div className="kh-vertex-wrap" data-testid="kh-vertex-panel">
                <svg
                  className="kh-vertex-svg"
                  viewBox={`0 0 ${vertexLayout.width} ${vertexLayout.height}`}
                  role="img"
                  aria-label="Palantir Vertex style directed multi-hop corridor graph"
                >
                  <rect width={vertexLayout.width} height={vertexLayout.height} fill="var(--kh-draft)" />
                  {Array.from({ length: vertexLayout.maxHops + 1 }).map((_, colIdx) => (
                    <g key={`col-${colIdx}`}>
                      <line
                        x1={70 + colIdx * vertexLayout.colW}
                        y1={28}
                        x2={70 + colIdx * vertexLayout.colW}
                        y2={vertexLayout.height - 14}
                        stroke="var(--kh-grat)"
                        strokeWidth={0.9}
                      />
                      <text
                        x={70 + colIdx * vertexLayout.colW}
                        y={19}
                        textAnchor="middle"
                        fontFamily="ui-monospace, Menlo, monospace"
                        fontSize={9.5}
                        fill="var(--kh-muted)"
                      >
                        {`HOP ${colIdx}`}
                      </text>
                    </g>
                  ))}
                  {vertexLayout.rows.map(({ arc, y, nodes }) => {
                    const isBlocked = arc.epistemicStatus === 'sanctioned-blocked';
                    const isSel = selected?.kind === 'arc' && selected.item.id === arc.id;
                    const stroke = isBlocked ? 'var(--kh-shu)' : arc.resolved ? 'var(--kh-teal)' : 'var(--kh-gutter)';
                    return (
                      <g
                        key={`vrow-${arc.id}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => { setSelected({ kind: 'arc', item: arc }); setInspectorTab('selected'); }}
                      >
                        <line
                          x1={nodes[0]?.x ?? 70}
                          y1={y}
                          x2={nodes[nodes.length - 1]?.x ?? 70}
                          y2={y}
                          stroke={stroke}
                          strokeWidth={isSel ? 2.6 : isBlocked ? 1.9 : 1.15}
                          strokeDasharray={isBlocked ? '5 3' : arc.resolved ? undefined : '3 3'}
                          strokeOpacity={isSel ? 1 : 0.8}
                        />
                        {nodes.map((node, ni) => {
                          const isMirNode = node.nodeId === 'scheme:mir' || node.nodeId === 'mir';
                          return (
                            <g key={`${arc.id}-${ni}`}>
                              <circle
                                cx={node.x}
                                cy={y}
                                r={isMirNode ? 6.8 : 4.2}
                                fill={isMirNode ? 'var(--kh-shu)' : isSel ? 'var(--kh-ink)' : 'var(--kh-surface)'}
                                stroke={stroke}
                                strokeWidth={1.4}
                              />
                              <text
                                x={node.x}
                                y={y - 8}
                                textAnchor="middle"
                                fontFamily="ui-monospace, Menlo, monospace"
                                fontSize={7.8}
                                fill={isMirNode ? 'var(--kh-shu)' : 'var(--kh-ink)'}
                              >
                                {node.nodeId.length > 22 ? node.nodeId.slice(0, 21) + '…' : node.nodeId}
                              </text>
                            </g>
                          );
                        })}
                        {isBlocked ? (
                          <g stroke="var(--kh-shu)" strokeWidth={1.9}>
                            <line x1={vertexLayout.width - 34} y1={y - 5} x2={vertexLayout.width - 24} y2={y + 5} />
                            <line x1={vertexLayout.width - 24} y1={y - 5} x2={vertexLayout.width - 34} y2={y + 5} />
                          </g>
                        ) : null}
                      </g>
                    );
                  })}
                </svg>
                <div className="kh-legend">
                  <span>Click any chain row to sync [03] Inspector &amp; Murakumo hypotheses · ✕ = sanctioned-blocked (Mir)</span>
                  <span>{vertexLayout.rows.length} multi-hop chains displayed</span>
                </div>
              </div>
            ) : null}

            {viewMode === 'object-view' ? (
              <div className="kh-object-view" data-testid="kh-object-view-panel">
                {selected?.kind === 'point' ? (
                  <div>
                    <div className="kh-object-view-head">
                      <div>
                        <p className="kh-kicker">Palantir Foundry Compatible Object View</p>
                        <h2 style={{ margin: 0, fontFamily: 'var(--kh-serif)', fontWeight: 400 }}>{selected.item.name}</h2>
                        <div className="kh-muted" style={{ fontFamily: 'var(--kh-mono)', fontSize: '0.72rem', marginTop: 4 }}>
                          RID: <code>{objectRidForPoint(selected.item)}</code>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span className={badgeClass(selected.item.epistemicStatus)}>{selected.item.epistemicStatus}</span>
                        <button
                          type="button"
                          className="kh-btn-sumi"
                          onClick={() => {
                            setGlobeCamera({ longitude: selected.item.lon, latitude: selected.item.lat, zoom: Math.max(2.6, globeCamera.zoom) });
                            setViewMode('globe-3d');
                          }}
                        >
                          Focus on 3D Globe →
                        </button>
                      </div>
                    </div>
                    <div className="kh-object-view-grid">
                      <div>
                        <dl className="kh-dl">
                          <dt>layer</dt><dd><code>{selected.item.layer}</code></dd>
                          <dt>subkind</dt><dd><code>{selected.item.subkind}</code></dd>
                          <dt>country / region</dt><dd>{selected.item.countryIso3} · {selected.item.region}</dd>
                          <dt>coordinates</dt><dd><code>{selected.item.lat.toFixed(4)}, {selected.item.lon.toFixed(4)}</code> ({selected.item.coordPrecision})</dd>
                          <dt>disposition</dt><dd><code>{selected.item.disposition}</code></dd>
                          <dt>requiresOwner</dt><dd><code>{String(selected.item.requiresOwner)}</code></dd>
                          <dt>sanctionedBlocked</dt><dd><code>{String(selected.item.sanctionedBlocked)}</code></dd>
                          <dt>licenseStatus</dt><dd>{selected.item.licenseStatus}</dd>
                          <dt>packCid</dt><dd>{selected.item.packCid ? <code>{selected.item.packCid}</code> : '—'}</dd>
                          <dt>sourceUrl</dt><dd><a href={selected.item.sourceUrl} target="_blank" rel="noreferrer noopener">{selected.item.sourceUrl}</a></dd>
                        </dl>
                      </div>
                      <div>
                        <span className="kh-control-label">Linked Corridors ({selectedArcIdsForPoint.size})</span>
                        <div className="kh-link-chip-list">
                          {dataset.arcs.filter((a) => selectedArcIdsForPoint.has(a.id)).map((arc) => (
                            <button
                              key={arc.id}
                              type="button"
                              className="kh-link-chip"
                              onClick={() => { setSelected({ kind: 'arc', item: arc }); setViewMode('vertex'); }}
                            >
                              {arc.chainId} ({arc.hops} hops · {arc.epistemicStatus}) → Vertex
                            </button>
                          ))}
                          {selectedArcIdsForPoint.size === 0 ? <span className="kh-muted">No direct endpoint corridor linked.</span> : null}
                        </div>
                        <span className="kh-control-label" style={{ display: 'block', marginTop: '0.85rem' }}>
                          Same-Jurisdiction Objects ({selected.item.countryIso3})
                        </span>
                        <div className="kh-link-chip-list">
                          {sameCountryNeighbors.map((nb) => (
                            <button
                              key={nb.id}
                              type="button"
                              className="kh-link-chip"
                              onClick={() => setSelected({ kind: 'point', item: nb })}
                            >
                              {nb.name} · {nb.layer} ({nb.epistemicStatus})
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : selected?.kind === 'arc' ? (
                  <div>
                    <div className="kh-object-view-head">
                      <div>
                        <p className="kh-kicker">Palantir Foundry Compatible Corridor Object</p>
                        <h2 style={{ margin: 0, fontFamily: 'var(--kh-serif)', fontWeight: 400 }}>{selected.item.label}</h2>
                        <div className="kh-muted" style={{ fontFamily: 'var(--kh-mono)', fontSize: '0.72rem', marginTop: 4 }}>
                          RID: <code>{objectRidForArc(selected.item)}</code>
                        </div>
                      </div>
                      <button type="button" className="kh-btn-sumi" onClick={() => setViewMode('vertex')}>Open in Vertex Graph →</button>
                    </div>
                    <p style={{ fontSize: '0.85rem' }}>{selected.item.summary}</p>
                    <ol className="kh-chain-list">
                      {selected.item.nodeSequence.map((n, i) => <li key={`${n}-${i}`}>{n}</li>)}
                    </ol>
                  </div>
                ) : (
                  <p className="kh-muted">Select an entity or corridor on Earth Map or Vertex Graph to inspect its Object View.</p>
                )}
              </div>
            ) : null}
          </div>
        </section>

        {/* [02] Collapsible Client SQL / Structured Filter Cell */}
        <section className="kh-cell" aria-label="Client SQL filter cell">
          <div className="kh-cell-idx">[02]</div>
          <div className="kh-sql-card">
            <div className="kh-sql-head">
              <span className="kh-sql-head-title">Client SQL &amp; Structured Filter · 0 server SQL calls · ⌘J</span>
              <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="kh-tag" data-testid="kh-sql-delta">
                  Pts {filtered.deltas.pointsShown}/{filtered.deltas.pointsTotal} ({filtered.deltas.pointsDelta >= 0 ? `+${filtered.deltas.pointsDelta}` : filtered.deltas.pointsDelta})
                </span>
                <span className="kh-tag">
                  Arcs {filtered.deltas.arcsShown}/{filtered.deltas.arcsTotal} ({filtered.deltas.arcsDelta >= 0 ? `+${filtered.deltas.arcsDelta}` : filtered.deltas.arcsDelta})
                </span>
                {sqlFilterApplied ? (
                  <button type="button" className="kh-btn-hair" onClick={() => setSqlFilterApplied(false)}>Clear Filter</button>
                ) : null}
                <button type="button" className="kh-btn-hair" onClick={() => setSqlOpen((v) => !v)}>
                  {sqlOpen ? 'Collapse' : 'Expand'}
                </button>
              </div>
            </div>

            {sqlOpen ? (
              <div className="kh-sql-body">
                <div className="kh-control-row">
                  <span className="kh-control-label">Presets</span>
                  {CLIENT_SQL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="kh-pill"
                      onClick={() => {
                        setSqlText(preset.sql);
                        runSql(preset.sql, false);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <textarea
                  className="kh-textarea"
                  aria-label="Read-only Client SQL query"
                  value={sqlText}
                  onChange={(e) => setSqlText(e.target.value)}
                />

                <div className="kh-control-row">
                  <button type="button" className="kh-btn-sumi" onClick={() => runSql(sqlText, false)}>Run Client SQL</button>
                  <button type="button" className="kh-btn-hair" onClick={() => runSql(sqlText, true)}>Run &amp; Filter Map</button>
                  <span className="kh-muted" style={{ fontFamily: 'var(--kh-mono)', fontSize: '0.72rem' }}>
                    Tables: <code>map_points</code> · <code>map_arcs</code> · <code>map_unmapped</code>
                    {sqlResult?.ok ? ` · ${sqlResult.matchedRowCount}/${sqlResult.totalTableRows} rows (Δ ${sqlResult.deltaRows}) · ${sqlResult.elapsedMs} ms · 0 server SQL` : ''}
                  </span>
                </div>

                {sqlResult && !sqlResult.ok ? (
                  <div className="kh-sql-err" role="alert">
                    <strong>{sqlResult.error}</strong>: {sqlResult.detail}
                  </div>
                ) : null}

                {sqlResult?.ok ? (
                  <div className="kh-table-wrap">
                    <table className="kh-table">
                      <thead>
                        <tr>
                          {sqlResult.columns.map((c) => <th key={c}>{c}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {sqlResult.rows.slice(0, 60).map((row, idx) => (
                          <tr
                            key={`${String(row.id ?? idx)}-${idx}`}
                            className="kh-row-click"
                            onClick={() => handleRowClick(sqlResult.table, row)}
                          >
                            {sqlResult.columns.map((col) => (
                              <td key={col}>{row[col] === null || row[col] === undefined ? '—' : String(row[col])}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {/* [03] Inspector & Murakumo qwen4-35b-a3b Analysis Panel */}
        <section className="kh-cell" aria-label="Inspector and Murakumo hypothesis panel">
          <div className="kh-cell-idx">[03]</div>
          <div className="kh-split">
            <div className="kh-panel">
              <div className="kh-tabs" role="tablist" aria-label="Inspector tabs">
                <button
                  type="button"
                  role="tab"
                  className="kh-pill"
                  aria-selected={inspectorTab === 'selected'}
                  aria-pressed={inspectorTab === 'selected'}
                  onClick={() => setInspectorTab('selected')}
                >
                  Selected Entity / Corridor
                </button>
                <button
                  type="button"
                  role="tab"
                  className="kh-pill"
                  aria-selected={inspectorTab === 'unmapped'}
                  aria-pressed={inspectorTab === 'unmapped'}
                  onClick={() => setInspectorTab('unmapped')}
                >
                  座標未確定 / Unmapped ({filtered.visibleUnmapped.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  className="kh-pill"
                  aria-selected={inspectorTab === 'provenance'}
                  aria-pressed={inspectorTab === 'provenance'}
                  onClick={() => setInspectorTab('provenance')}
                >
                  Provenance &amp; Overlays
                </button>
              </div>

              {inspectorTab === 'selected' ? (
                selected?.kind === 'point' ? (
                  <div>
                    <div className="kh-prov-strip" style={{ marginBottom: '0.4rem' }}>
                      <span className={badgeClass(selected.item.epistemicStatus)}>{selected.item.epistemicStatus}</span>
                      <span className="kh-tag">{selected.item.layer}</span>
                      <span className="kh-tag">{selected.item.disposition}</span>
                      {selected.item.requiresOwner ? <span className="kh-tag kh-tag-warn">requiresOwner: true</span> : null}
                    </div>
                    <h2>{selected.item.name}</h2>
                    {selected.item.nameJa ? <p className="kh-muted" style={{ marginTop: '-0.35rem' }}>{selected.item.nameJa}</p> : null}
                    {selected.item.sanctionedBlocked ? (
                      <div className="kh-alert-sanctioned" role="alert">
                        <strong>SANCTIONED-BLOCKED (Reference Only):</strong> Live connection, routing, and settlement are fail-closed. Requires owner &amp; legal gate review.
                      </div>
                    ) : null}
                    <p style={{ fontSize: '0.84rem', margin: '0.45rem 0' }}>{selected.item.summary}</p>
                    <dl className="kh-dl">
                      <dt>id</dt><dd><code>{selected.item.id}</code></dd>
                      <dt>country / region</dt><dd>{selected.item.countryIso3} · {selected.item.region}</dd>
                      <dt>coordinates</dt><dd><code>{selected.item.lat.toFixed(4)}, {selected.item.lon.toFixed(4)}</code> ({selected.item.coordPrecision}) — {selected.item.coordBasis}</dd>
                      <dt>licenseStatus</dt><dd>{selected.item.licenseStatus}</dd>
                      <dt>probeStatus</dt><dd><code>{selected.item.probeStatus ?? '—'}</code></dd>
                      <dt>collected / denom</dt><dd>{fmtNum(selected.item.collectedRows)} / {fmtNum(selected.item.officialDenominator)} ({fmtPct(selected.item.coverageRatio)})</dd>
                      <dt>packCid</dt><dd>{selected.item.packCid ? <code>{selected.item.packCid}</code> : '—'}</dd>
                      <dt>standards</dt><dd>{selected.item.standards.join(', ') || '—'}</dd>
                      <dt>sourceUrl</dt>
                      <dd>
                        <a href={selected.item.sourceUrl} target="_blank" rel="noreferrer noopener">{selected.item.sourceUrl}</a>
                        {selected.item.sourceUrlNote ? <div className="kh-muted" style={{ fontSize: '0.72rem' }}>{selected.item.sourceUrlNote}</div> : null}
                      </dd>
                      <dt>sourceRef</dt><dd><code>{selected.item.sourceRef}</code></dd>
                    </dl>
                  </div>
                ) : selected?.kind === 'arc' ? (
                  <div>
                    <div className="kh-prov-strip" style={{ marginBottom: '0.4rem' }}>
                      <span className={badgeClass(selected.item.epistemicStatus)}>{selected.item.epistemicStatus}</span>
                      <span className="kh-tag">{selected.item.hops} hops</span>
                      <span className="kh-tag">{selected.item.resolved ? 'resolved' : 'blocked'}</span>
                      {selected.item.requiresOwner ? <span className="kh-tag kh-tag-warn">requiresOwner: true</span> : null}
                    </div>
                    <h2>{selected.item.label}</h2>
                    {selected.item.blockedReason === 'sanctioned-blocked' ? (
                      <div className="kh-alert-sanctioned" role="alert">
                        <strong>CORRIDOR BLOCKED:</strong> <code>sanctioned-blocked</code> — path halted fail-closed.
                      </div>
                    ) : null}
                    <p style={{ fontSize: '0.84rem', margin: '0.45rem 0' }}>{selected.item.summary}</p>
                    <dl className="kh-dl">
                      <dt>chainId</dt><dd><code>{selected.item.chainId}</code></dd>
                      <dt>endpoints</dt><dd>{selected.item.fromLabel} → {selected.item.toLabel}</dd>
                      <dt>packCid</dt><dd>{selected.item.packCid ? <code>{selected.item.packCid}</code> : '—'}</dd>
                      <dt>sourceUrl</dt><dd><a href={selected.item.sourceUrl} target="_blank" rel="noreferrer noopener">{selected.item.sourceUrl}</a></dd>
                    </dl>
                    <p className="kh-control-label">Hop Sequence ({selected.item.nodeSequence.length} nodes)</p>
                    <ol className="kh-chain-list">
                      {selected.item.nodeSequence.map((node, i) => <li key={`${node}-${i}`}>{node}</li>)}
                    </ol>
                  </div>
                ) : selected?.kind === 'overlay' ? (
                  <div>
                    <div className="kh-prov-strip" style={{ marginBottom: '0.4rem' }}>
                      <span className="kh-tag kh-tag-ok">observed</span>
                      <span className="kh-tag">{selected.item.kind}</span>
                      <span className="kh-tag">commercial-OK</span>
                    </div>
                    {selected.item.kind === 'hojin' ? (
                      <>
                        <h2>{selected.item.item.name}</h2>
                        <dl className="kh-dl">
                          <dt>pointId</dt><dd><code>{selected.item.item.pointId}</code></dd>
                          <dt>source</dt><dd><code>{selected.item.item.source}</code></dd>
                          <dt>entityKind</dt><dd><code>{selected.item.item.entityKind}</code></dd>
                          <dt>country / city</dt><dd>{selected.item.item.country}{selected.item.item.city ? ` · ${selected.item.item.city}` : ''}</dd>
                          <dt>coordinates</dt><dd><code>{selected.item.item.lat.toFixed(4)}, {selected.item.item.lon.toFixed(4)}</code></dd>
                          <dt>license</dt><dd>{selected.item.item.license} ({selected.item.item.licenseDisposition})</dd>
                        </dl>
                      </>
                    ) : selected.item.kind === 'shijo-venue' ? (
                      <>
                        <h2>{selected.item.item.name} ({selected.item.item.mic})</h2>
                        <dl className="kh-dl">
                          <dt>venueId</dt><dd><code>{selected.item.item.venueId}</code></dd>
                          <dt>kind</dt><dd><code>{selected.item.item.kind}</code></dd>
                          <dt>country / city</dt><dd>{selected.item.item.countryIso2} · {selected.item.item.city}</dd>
                          <dt>entities / events</dt><dd>{fmtNum(selected.item.item.entityCount)} / {fmtNum(selected.item.item.eventCount)}</dd>
                          <dt>coordinates</dt><dd><code>{selected.item.item.lat.toFixed(4)}, {selected.item.item.lon.toFixed(4)}</code></dd>
                        </dl>
                      </>
                    ) : selected.item.kind === 'shijo-country' ? (
                      <>
                        <h2>{selected.item.item.name} ({selected.item.item.iso2})</h2>
                        <dl className="kh-dl">
                          <dt>iso3</dt><dd><code>{selected.item.item.iso3}</code></dd>
                          <dt>issuerCount</dt><dd>{fmtNum(selected.item.item.issuerCount)}</dd>
                          <dt>coordSource</dt><dd><code>{selected.item.item.coordSource}</code></dd>
                        </dl>
                      </>
                    ) : selected.item.kind === 'hojin-arc' ? (
                      <>
                        <h2>{selected.item.item.fromCountry} → {selected.item.item.toCountry}</h2>
                        <dl className="kh-dl">
                          <dt>arcId</dt><dd><code>{selected.item.item.arcId}</code></dd>
                          <dt>relKind</dt><dd><code>{selected.item.item.relKind}</code></dd>
                          <dt>count</dt><dd>{fmtNum(selected.item.item.count)}</dd>
                        </dl>
                      </>
                    ) : (
                      <>
                        <h2>{selected.item.item.fromVenue} → {selected.item.item.toVenue}</h2>
                        <dl className="kh-dl">
                          <dt>arcId</dt><dd><code>{selected.item.item.arcId}</code></dd>
                          <dt>relKind</dt><dd><code>{selected.item.item.relKind}</code></dd>
                          <dt>count</dt><dd>{fmtNum(selected.item.item.count)}</dd>
                        </dl>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="kh-muted">Click any marker, macro bubble, or corridor arc on the 3D Globe or 2D Map to inspect verified provenance and fields.</p>
                )
              ) : null}

              {inspectorTab === 'unmapped' ? (
                <div>
                  <h2>座標未確定 / Unmapped Entities</h2>
                  <p className="kh-muted">
                    Zero fabricated coordinates: entities awaiting geocoding, privacy/API-key owner gates, or lacking physical location (standards/classifications) are accounted for explicitly below.
                  </p>
                  <div className="kh-table-wrap">
                    <table className="kh-table">
                      <thead>
                        <tr><th>Entity Group</th><th>Layer</th><th>Count</th><th>Status</th><th>Reason</th></tr>
                      </thead>
                      <tbody>
                        {filtered.visibleUnmapped.map((rec) => (
                          <tr key={rec.id}>
                            <td><a href={rec.sourceUrl} target="_blank" rel="noreferrer noopener">{rec.name}</a></td>
                            <td><code>{rec.layer}</code></td>
                            <td>{fmtNum(rec.entityCount)}</td>
                            <td><span className={badgeClass(rec.epistemicStatus)}>{rec.epistemicStatus}</span>{rec.requiresOwner ? <span className="kh-tag kh-tag-warn" style={{ marginLeft: 4 }}>owner</span> : null}</td>
                            <td>{rec.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              {inspectorTab === 'provenance' ? (
                <div>
                  <h2>Provenance, Guards &amp; Track Overlays</h2>
                  <dl className="kh-dl">
                    <dt>schemaVersion</dt><dd><code>{dataset.schemaVersion}</code></dd>
                    <dt>datasetSha256</dt><dd><code>{dataset.datasetSha256}</code></dd>
                    <dt>generatedAtUtc</dt><dd><code>{dataset.generatedAtUtc}</code></dd>
                    <dt>defaultProjection</dt><dd><code>{dataset.guards.defaultProjection}</code> (_GlobeView)</dd>
                    <dt>licensePolicy</dt><dd>commercial-OK only (<code>commercialOkOnly=true</code>, <code>ncBulkExcluded=true</code>)</dd>
                    <dt>snapshotRef</dt><dd><code>{dataset.provenance.itonamiCommit.slice(0, 12)}</code> / <code>{dataset.provenance.apexCommit.slice(0, 12)}</code></dd>
                    <dt>kinyu-kessai CID</dt><dd><code>{dataset.provenance.kinyuKessaiOntologyCid ?? '—'}</code></dd>
                    <dt>hojin-chishiki CID</dt><dd><code>{dataset.provenance.hojinChishikiOntologyCid ?? '—'}</code></dd>
                    <dt>baseMapBlockCid</dt><dd><code>{dataset.provenance.baseMapBlockCid}</code> (AWAI-3464, externalMapApiUsed=false)</dd>
                    <dt>baseMapGunzipSha</dt><dd><code>{dataset.provenance.baseMapGunzipSha256}</code></dd>
                    <dt>Natural Earth CC0</dt><dd><code>receipt:{dataset.provenance.baseMapReceiptRequestId.slice(0, 14)}…</code></dd>
                    {dataset.provenance.hojinWave4 ? (
                      <>
                        <dt>Hojin Wave 4</dt>
                        <dd>
                          <code>merged</code> · B2 <code>{dataset.provenance.hojinWave4.b2OntologyCid.slice(0, 16)}…</code> · sha256 <code>{dataset.provenance.hojinWave4.sourceSha256.slice(0, 12)}…</code>
                          <div className="kh-muted" style={{ fontSize: '0.7rem' }}>
                            {fmtNum(dataset.provenance.hojinWave4.totalPoints)} pts ({fmtNum(dataset.provenance.hojinWave4.issuers)}i / {dataset.provenance.hojinWave4.nonprofits}np / {dataset.provenance.hojinWave4.exchanges}ex) · {dataset.provenance.hojinWave4.arcsCount} arcs · FIRDS {fmtNum(dataset.provenance.hojinWave4.esmaFirdsPacked)} · CRA {fmtNum(dataset.provenance.hojinWave4.craCollected)}/{fmtNum(dataset.provenance.hojinWave4.craDenominator)} · ACNC {fmtNum(dataset.provenance.hojinWave4.acncCollected)} · GeoNames {fmtNum(dataset.provenance.hojinWave4.geonamesSampleSize)} ({(dataset.provenance.hojinWave4.geonamesFullMatchRate * 100).toFixed(2)}%) · MultiHop {fmtNum(dataset.provenance.hojinWave4.multiHopNodesPacked)}/{fmtNum(dataset.provenance.hojinWave4.multiHopEdgesPacked)}
                          </div>
                        </dd>
                      </>
                    ) : null}
                    {dataset.provenance.shijoWave2 ? (
                      <>
                        <dt>Shijo Wave 2</dt>
                        <dd>
                          <code>merged</code> · B2 <code>{dataset.provenance.shijoWave2.b2OntologyCid.slice(0, 16)}…</code> · sha256 <code>{dataset.provenance.shijoWave2.sourceSha256.slice(0, 12)}…</code>
                          <div className="kh-muted" style={{ fontSize: '0.7rem' }}>
                            {dataset.provenance.shijoWave2.venuesCount} venues · {dataset.provenance.shijoWave2.countriesMapped} countries ({dataset.provenance.shijoWave2.countriesUnmeasured} unmeasured: {dataset.provenance.shijoWave2.unmeasuredCountryIds.join(',')}) · {dataset.provenance.shijoWave2.arcsCount} arcs · WSS {fmtNum(dataset.provenance.shijoWave2.wssTicksTotal)} ticks / {fmtNum(dataset.provenance.shijoWave2.wssValidIntervals)} valid-intervals · Market Graph {fmtNum(dataset.provenance.shijoWave2.marketGraphNodes)}/{fmtNum(dataset.provenance.shijoWave2.marketGraphEdges)} ({dataset.provenance.shijoWave2.verifiedChains} chains)
                          </div>
                        </dd>
                      </>
                    ) : null}
                    <dt>Track 1 (AWAI-4714)</dt>
                    <dd>
                      <code>{dataset.trackOverlays.awai4714}</code>
                      {dataset.provenance.track1Wave2 ? (
                        <div className="kh-muted" style={{ fontSize: '0.7rem' }}>
                          <code>{dataset.provenance.track1Wave2.commit.slice(0, 10)}</code> · B2 <code>{dataset.provenance.track1Wave2.ontologyCid.slice(0, 16)}…</code> · v1 <code>{dataset.provenance.track1Wave2.v1RootCid.slice(0, 16)}…</code>
                          <br />
                          {dataset.provenance.track1Wave2.countriesMapped}/{dataset.provenance.track1Wave2.countriesTotal} countries · {dataset.provenance.track1Wave2.centralBanksMapped}/{dataset.provenance.track1Wave2.centralBanksTotal} CBs · {fmtNum(dataset.provenance.track1Wave2.venuesMapped)}/{fmtNum(dataset.provenance.track1Wave2.venuesTotalActive)} MICs · {dataset.provenance.track1Wave2.paymentOrgsObservedPrimary}/{dataset.provenance.track1Wave2.paymentOrgsHypothesis}/{dataset.provenance.track1Wave2.paymentOrgsUnverified} rails · {dataset.provenance.track1Wave2.murakumoInsightsCount} insights
                        </div>
                      ) : null}
                    </dd>
                    <dt>Track 2 (AWAI-4716)</dt>
                    <dd>
                      <code>{dataset.trackOverlays.awai4716}</code>
                      {dataset.provenance.track2Wave3 ? (
                        <div className="kh-muted" style={{ fontSize: '0.7rem' }}>
                          <code>{dataset.provenance.track2Wave3.commit.slice(0, 10)}</code> · B2 <code>{dataset.provenance.track2Wave3.ontologyCid.slice(0, 16)}…</code> · v1 <code>{dataset.provenance.track2Wave3.snapshotV1RootCid.slice(0, 16)}…</code>
                          <br />
                          {fmtNum(dataset.provenance.track2Wave3.issuersTotal)} issuers ({dataset.provenance.track2Wave3.issuersViewportSampled} sampled) · {fmtNum(dataset.provenance.track2Wave3.nonprofitsTotal)} nonprofits ({dataset.provenance.track2Wave3.nonprofitsViewportSampled} sampled) · {dataset.provenance.track2Wave3.exchangesTotal} exchanges ({dataset.provenance.track2Wave3.exchangesAdmitted} admitted / {dataset.provenance.track2Wave3.exchangesRejected} rejected) · GeoNames {(dataset.provenance.track2Wave3.geonamesWave2FullMatchRate * 100).toFixed(2)}%→{(dataset.provenance.track2Wave3.geonamesWave3FullMatchRate * 100).toFixed(2)}% · {dataset.provenance.track2Wave3.murakumoInsightsCount} insights
                          <br />
                          {dataset.provenance.track2Wave3.auAcncWave3StatusSummary}
                        </div>
                      ) : null}
                    </dd>
                    {dataset.provenance.track1Wave2?.murakumoManualAuditNote ? (
                      <>
                        <dt>Sample-12 Audit</dt>
                        <dd style={{ fontSize: '0.74rem' }}>{dataset.provenance.track1Wave2.murakumoManualAuditNote}</dd>
                      </>
                    ) : null}
                    <dt>Murakumo receipt</dt><dd><code>{dataset.provenance.murakumoReceiptPath}</code></dd>
                    <dt>Murakumo prompt</dt><dd><code>{dataset.provenance.murakumoPromptSha256 ?? '—'}</code></dd>
                  </dl>
                  <div className="kh-table-wrap">
                    <table className="kh-table">
                      <thead><tr><th>Source</th><th>Ref</th><th>SHA-256</th><th>License</th></tr></thead>
                      <tbody>
                        {dataset.provenance.sources.map((s) => (
                          <tr key={s.id}>
                            <td><code>{s.id}</code></td>
                            <td><code>{s.ref.slice(0, 8)}</code></td>
                            <td><code>{s.sha256.slice(0, 12)}…</code></td>
                            <td>{s.license}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>

            <aside className="kh-panel" aria-label="Murakumo qwen4-35b-a3b hypotheses">
              <h2>Murakumo qwen4-35b-a3b Analysis</h2>
              <p className="kh-muted" style={{ marginTop: '-0.25rem' }}>
                Non-binding cartographic &amp; corridor inferences (<strong>{EPISTEMIC_META.hypothesis.labelJa}</strong> · <code>epistemicStatus: &quot;hypothesis&quot;</code> · Data != Authority).
              </p>
              <div className="kh-control-row" style={{ marginBottom: '0.65rem' }} role="group" aria-label="Filter Murakumo hypotheses">
                <button type="button" className="kh-pill" aria-pressed={hypFilter === 'contextual'} onClick={() => setHypFilter('contextual')}>
                  Contextual
                </button>
                <button type="button" className="kh-pill" data-testid="kh-hyp-caveats" aria-pressed={hypFilter === 'caveats'} onClick={() => setHypFilter('caveats')}>
                  Audit Caveats ({hypCounts.caveats})
                </button>
                <button type="button" className="kh-pill" aria-pressed={hypFilter === 'track1'} onClick={() => setHypFilter('track1')}>
                  Track 1 ({hypCounts.track1})
                </button>
                <button type="button" className="kh-pill" aria-pressed={hypFilter === 'track2'} onClick={() => setHypFilter('track2')}>
                  Track 2 ({hypCounts.track2})
                </button>
                <button type="button" className="kh-pill" aria-pressed={hypFilter === 'all'} onClick={() => setHypFilter('all')}>
                  All ({hypCounts.total})
                </button>
              </div>
              <div className="kh-hyp-scroll">
                {contextualHypotheses.map((h) => (
                  <article key={h.id} className="kh-hyp-card" data-hyp-id={h.id}>
                    <div className="kh-hyp-head">
                      <span className="kh-tag kh-tag-warn">HYPOTHESIS · qwen4-35b-a3b</span>
                      <span className="kh-tag">{h.confidence}</span>
                      {h.riskLevel ? <span className="kh-tag">risk:{h.riskLevel}</span> : null}
                      <span className="kh-tag">{h.subjectId}</span>
                    </div>
                    {h.titleEn || h.titleJa ? (
                      <h3 className="kh-hyp-title">{h.titleJa ? `${h.titleJa} — ` : ''}{h.titleEn ?? ''}</h3>
                    ) : null}
                    <p className="kh-hyp-text">{h.hypothesis}</p>
                    {h.hypothesisJa ? <p className="kh-hyp-text kh-muted">{h.hypothesisJa}</p> : null}
                    {h.manualReviewNote ? (
                      <div className="kh-hyp-review-note" role="note">
                        <span className="kh-hyp-review-label">Manual Audit Note (Raw Model Text Unmodified)</span>
                        {h.manualReviewNote}
                      </div>
                    ) : null}
                    <div className="kh-hyp-meta">
                      promptSha256: {h.promptSha256.slice(0, 16)}… · {h.taskKind} · {h.sourceRef}
                    </div>
                  </article>
                ))}
              </div>
            </aside>
          </div>
        </section>
      </main>
    </div>
  );
}
