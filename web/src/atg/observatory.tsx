// AWAI-4615: Yataverse ATG Ontology Observatory (React 19 + deck.gl 9.4.2).
// Shared dark glassmorphism surface for /ontology/viewer and
// /ontology/position-map*. Read-only projection (Data != Authority).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';
import { ATG_LAYOUT_MODES, type AtgLayoutMode } from '../../../ontology/atg-layout/atg-layout.mts';
import { AtgSvgFallback } from './svg.js';
import { atgKindColor, factorColor, type AtgEdge, type AtgFactor, type AtgLayout, type AtgSite } from './types.mjs';
import { boundingSphere, computeOrbitFitZoom, displayLabel, displayLabelTruncated, layoutLabelBoxes, ATG_WORLD_RADIUS } from './view-fit.mjs';

export const ATG_MODES = ATG_LAYOUT_MODES;

export function isWebGlAvailable(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch { return false; }
}

type DeckLayers = Record<string, new (props: Record<string, unknown>) => unknown>;

function bezier(a: number[], b: number[], lift: number): number[][] {
  const pts: number[][] = [];
  const steps = 16;
  const mid = [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2, Math.max(a[2]!, b[2]!) + lift];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; const u = 1 - t;
    pts.push([
      u * u * a[0]! + 2 * u * t * mid[0]! + t * t * b[0]!,
      u * u * a[1]! + 2 * u * t * mid[1]! + t * t * b[1]!,
      u * u * a[2]! + 2 * u * t * mid[2]! + t * t * b[2]!,
    ]);
  }
  return pts;
}

function prefersReducedMotion(): boolean {
  try { return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
  catch { return false; }
}

function ATgFrameR(layout: AtgLayout): number {
  const pts = layout.sites.map((s) => s.point);
  const sphere = boundingSphere(pts);
  return Math.max(sphere.radius * 1.15, ATG_WORLD_RADIUS * 0.7);
}

function fitTarget(layout: AtgLayout): { center: [number, number, number]; radius: number } {
  const sphere = boundingSphere(layout.sites.map((s) => s.point));
  return { center: [sphere.center.x, sphere.center.y, sphere.center.z], radius: sphere.radius };
}

export function AtgDeckCanvas(props: {
  layout: AtgLayout;
  viewMode: 'orbit' | 'plan';
  autoOrbit: boolean;
  showHulls: boolean; showArcs: boolean; showDropPins: boolean; showLabels: boolean;
  visibleKinds: Record<string, boolean>;
  selectedId: string | null;
  onSelect: (site: AtgSite | null, factor: AtgFactor | null) => void;
  onWebGlUnavailable: () => void;
}): ReactElement {
  const [DeckGLComponent, setDeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [layersModule, setLayersModule] = useState<DeckLayers | null>(null);
  const [viewsModule, setViewsModule] = useState<Record<string, unknown> | null>(null);
  const [orbit, setOrbit] = useState<number>(-28);
  const rafRef = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [reactModule, layers, core] = await Promise.all([import('@deck.gl/react'), import('@deck.gl/layers'), import('@deck.gl/core')]);
        if (cancelled) return;
        setDeckGLComponent(() => (reactModule as unknown as { DeckGL: ComponentType<Record<string, unknown>> }).DeckGL);
        setLayersModule(layers as unknown as DeckLayers);
        setViewsModule(core as unknown as Record<string, unknown>);
      } catch { if (!cancelled) props.onWebGlUnavailable(); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!props.autoOrbit) return;
    let raf = 0;
    const tick = () => { setOrbit((o) => o + 0.25); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    rafRef.current = raf;
    return () => cancelAnimationFrame(raf);
  }, [props.autoOrbit]);
  const layers = useMemo(() => {
    if (!DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const layout = props.layout;
    const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
    const visibleSites = layout.sites.filter((s) => props.visibleKinds[s.kind] !== false);
    const selected = props.selectedId ? byId.get(props.selectedId) : undefined;
    const built: unknown[] = [];
    const LineLayer = L.LineLayer; const PathLayer = L.PathLayer;
    const ScatterplotLayer = L.ScatterplotLayer; const TextLayer = L.TextLayer;
    const SolidPolygonLayer = L.SolidPolygonLayer; const PolygonLayer = L.PolygonLayer;
    const frameR = Math.max(60, Math.round(ATgFrameR(layout)));
    // 1. Base reference plane: axes + valuation rings.
    if (LineLayer) {
      const R = frameR;
      const rings = [0.28, 0.52, 0.78, 1.0].map((f) => R * f).map((r) => {
        const segs: number[][] = [];
        for (let i = 0; i < 48; i++) {
          const a1 = (2 * Math.PI * i) / 48; const a2 = (2 * Math.PI * (i + 1)) / 48;
          segs.push([Math.cos(a1) * r, Math.sin(a1) * r, 0, Math.cos(a2) * r, Math.sin(a2) * r, 0]);
        }
        return segs;
      });
      const ringData = rings.flat().map((seg, i) => ({ from: [seg[0], seg[1], seg[2]], to: [seg[3], seg[4], seg[5]], i }));
      built.push(new LineLayer({
        id: 'atg-reference-plane', data: [
          { from: [-R, 0, 0], to: [R, 0, 0] }, { from: [0, -R, 0], to: [0, R, 0] }, ...ringData.map((d) => ({ from: d.from, to: d.to })),
        ],
        getSourcePosition: (d: { from: number[] }) => d.from, getTargetPosition: (d: { to: number[] }) => d.to,
        getColor: [56, 189, 248, 40], getWidth: 1, widthUnits: 'pixels',
      }));
    }
    // 2. Tensor convex-hull cells.
    if (props.showHulls && SolidPolygonLayer) {
      const hullFactors = layout.factors.filter((f) => f.hull2d.length >= 3);
      built.push(new SolidPolygonLayer({
        id: 'atg-hull-fill', data: hullFactors,
        getPolygon: (f: AtgFactor) => f.hull2d.map((p) => {
          const c = f.centroid; const p3 = f.points[0];
          void p3;
          return [p.x, p.y, c.z];
        }),
        getFillColor: (f: AtgFactor) => {
          const c = factorColor(f);
          const hot = selected && f.siteIds.includes(selected.id);
          return [c[0], c[1], c[2], hot ? 150 : selected ? 22 : c[3]];
        },
        pickable: true,
        onClick: (info: { object?: AtgFactor }) => { if (info.object) props.onSelect(byId.get(info.object.siteIds[0]!) ?? null, info.object); },
      }));
      if (PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'atg-hull-rim', data: hullFactors,
          getPolygon: (f: AtgFactor) => f.hull2d.map((p) => [p.x, p.y, f.centroid.z]),
          getLineColor: (f: AtgFactor) => {
            const c = factorColor(f);
            const hot = selected && f.siteIds.includes(selected.id);
            return [c[0], c[1], c[2], hot ? 255 : selected ? 50 : 170];
          },
          getLineWidth: 1.5, lineWidthUnits: 'pixels', filled: false, stroked: true,
        }));
      }
    }
    // 3. Height drop-pins.
    if (props.showDropPins && LineLayer) {
      built.push(new LineLayer({
        id: 'atg-drop-pins', data: visibleSites,
        getSourcePosition: (s: AtgSite) => [s.point.x, s.point.y, 0],
        getTargetPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getColor: (s: AtgSite) => { const c = atgKindColor(s.kind, s.lifecycle); return [c[0], c[1], c[2], 110]; },
        getWidth: 1, widthUnits: 'pixels',
      }));
    }
    // 4. Geodesic tensor wires (3D Bezier PathLayer).
    if (props.showArcs && PathLayer) {
      const arcs = layout.edges.map((e: AtgEdge) => {
        const a = byId.get(e.from); const b = byId.get(e.to);
        if (!a || !b) return null;
        const lift = Math.min(30, 6 + e.length * 0.12);
        return { id: e.id, path: bezier([a.point.x, a.point.y, a.point.z], [b.point.x, b.point.y, b.point.z], lift), edge: e };
      }).filter(Boolean) as { id: string; path: number[][]; edge: AtgEdge }[];
      built.push(new PathLayer({
        id: 'atg-tensor-wires', data: arcs,
        getPath: (d: { path: number[][] }) => d.path,
        getColor: (d: { edge: AtgEdge }) => {
          const hot = selected && (d.edge.from === selected.id || d.edge.to === selected.id);
          if (d.edge.kind === 'delta' || d.edge.kind.includes('join')) return [251, 191, 36, hot ? 255 : selected ? 60 : 200];
          return [100, 160, 220, hot ? 255 : selected ? 60 : 150];
        },
        getWidth: (d: { edge: AtgEdge }) => (d.edge.kind === 'delta' ? 2.5 : 1.2),
        widthUnits: 'pixels', pickable: true,
        onClick: (info: { object?: { edge: AtgEdge } }) => {
          const ed = info.object?.edge;
          if (ed) props.onSelect(byId.get(ed.from) ?? null, layout.factors.find((f) => f.siteIds.includes(ed.from) && f.siteIds.includes(ed.to)) ?? null);
        },
      }));
    }
    // 5. Glowing site beacons (halo + core).
    if (ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'atg-halo', data: visibleSites,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getRadius: (s: AtgSite) => 14 + Math.min(10, s.degree * 1.2),
        radiusUnits: 'pixels',
        getFillColor: (s: AtgSite) => { const c = atgKindColor(s.kind, s.lifecycle); return [c[0], c[1], c[2], selected && selected.id !== s.id ? 35 : 70]; },
        billboard: true, pickable: false,
      }));
      built.push(new ScatterplotLayer({
        id: 'atg-sites', data: visibleSites,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getRadius: (s: AtgSite) => 5 + Math.min(4, s.degree * 0.6),
        radiusUnits: 'pixels',
        getFillColor: (s: AtgSite) => { const c = atgKindColor(s.kind, s.lifecycle); return selected && selected.id !== s.id ? [c[0], c[1], c[2], 90] : [c[0], c[1], c[2], 245]; },
        getLineColor: (s: AtgSite) => (selected?.id === s.id ? [224, 242, 254, 255] : [4, 7, 18, 200]),
        stroked: true, lineWidthUnits: 'pixels', getLineWidth: (s: AtgSite) => (selected?.id === s.id ? 2.5 : 1),
        billboard: true, pickable: true,
        onClick: (info: { object?: AtgSite }) => { if (info.object) props.onSelect(info.object, layout.factors.find((f) => f.siteIds.includes(info.object!.id)) ?? null); },
      }));
      // Floor anchors.
      built.push(new ScatterplotLayer({
        id: 'atg-floor-anchors', data: visibleSites,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, 0],
        getRadius: 3, radiusUnits: 'pixels',
        getFillColor: (s: AtgSite) => { const c = atgKindColor(s.kind, s.lifecycle); return [c[0], c[1], c[2], 160]; },
        billboard: true, pickable: false,
      }));
    }
    // 6. Labels: connectors/object-types always; facts on selection.
    if (props.showLabels && TextLayer) {
      const labeledAll = visibleSites.filter((s) => s.kind === 'connector' || s.kind === 'object-type' || s.kind === 'subject' || selected?.id === s.id);
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const labelBoxes = labeledAll.map((s) => ({ id: s.id, kind: s.kind, degree: s.degree, box: { x: (vw / 2 + s.point.x * 0.35), y: (vh / 2 - s.point.y * 0.35), w: 110, h: 16 } }));
      const keptLabels = layoutLabelBoxes(labelBoxes);
      const labeled = labeledAll.filter((s) => s.id === selected?.id || keptLabels.has(s.id));
      built.push(new TextLayer({
        id: 'atg-labels', data: labeled,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getText: (s: AtgSite) => displayLabelTruncated(s.label, s.id, 16),
        getSize: 12, sizeUnits: 'pixels',
        getColor: [226, 232, 240, 255],
        background: true, getBackgroundColor: [10, 16, 34, 200],
        getPixelOffset: [10, -10],
        fontFamily: 'system-ui, sans-serif',
      }));
    }
    return built;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [DeckGLComponent, layersModule, props.layout, props.viewMode, props.showHulls, props.showArcs, props.showDropPins, props.showLabels, props.visibleKinds, props.selectedId]);
  if (!DeckGLComponent) {
    return <p data-testid="atg-loading" className="atg-hud-muted">Loading ATG tensor space…</p>;
  }
  const Deck = DeckGLComponent;
  const OrbitView = (viewsModule?.OrbitView ?? viewsModule?.default) as unknown;
  const OrthographicView = viewsModule?.OrthographicView as unknown;
  const fit = fitTarget(props.layout);
  const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const fitZoom = computeOrbitFitZoom(viewW, viewH, fit.radius, 0.68);
  const deckProps: Record<string, unknown> = {
    layers, controller: true, width: '100%', height: '100%',
    getCursor: ({ isHovering }: { isHovering: boolean }) => (isHovering ? 'pointer' : 'grab'),
    parameters: { clearColor: [0.016, 0.027, 0.07, 1] },
  };
  if (props.viewMode === 'orbit' && OrbitView) {
    deckProps.views = new (OrbitView as new (p: Record<string, unknown>) => unknown)({ id: 'atg-orbit' });
    deckProps.initialViewState = { target: fit.center, zoom: fitZoom, minZoom: -6, maxZoom: 6, rotationX: 34, rotationOrbit: props.autoOrbit ? orbit : -28 };
  } else if (OrthographicView) {
    deckProps.views = new (OrthographicView as new (p: Record<string, unknown>) => unknown)({ id: 'atg-plan' });
    deckProps.initialViewState = { target: fit.center, zoom: fitZoom, minZoom: -6, maxZoom: 6 };
  } else {
    deckProps.initialViewState = { target: fit.center, zoom: fitZoom, minZoom: -6, maxZoom: 6, rotationX: 34, rotationOrbit: props.autoOrbit ? orbit : -28 };
  }
  return <Deck {...deckProps} />;
}

const MODE_LABELS: Record<string, string> = {
  'hilbert-3d': 'Hilbert 3D', 'mean-width-relaxed': 'Mean-Width Relaxed', 'adelic-shells': 'Adelic Shells', 'layered-tensor': 'Tensor Strata',
};

export function AtgInspector(props: { site: AtgSite | null; factor: AtgFactor | null; layout: AtgLayout; viewerHref: string }): ReactElement {
  const { site, factor, layout } = props;
  if (!site && !factor) {
    return (
      <aside className="atg-drawer" data-testid="atg-inspector" aria-label="ATG inspector">
        <h2>Inspector</h2>
        <p className="atg-hud-muted">Select a site or tensor factor to inspect its coordinates, height and mean-width costs.</p>
        <p className="atg-badge" title={layout.declaration}>{'ATG-inspired deterministic projection (not a proof)'}</p>
      </aside>
    );
  }
  const factors = site ? layout.factors.filter((f) => f.siteIds.includes(site.id)) : factor ? [factor] : [];
  const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
  return (
    <aside className="atg-drawer" data-testid="atg-inspector" aria-label="ATG inspector">
      <h2>{site?.label ?? factor?.kind ?? 'Tensor factor'}</h2>
      {site ? (
        <>
          <p><span className="atg-dot" style={{ background: site.kind === 'connector' ? '#38bdf8' : site.kind === 'object-type' ? '#a78bfa' : site.kind === 'fact' ? '#34d399' : site.lifecycle === 'proposed' ? '#fbbf24' : '#94a3b8' }} />{site.kind}{site.lifecycle ? ' · ' + site.lifecycle : ''} · degree {site.degree}</p>
          <dl>
            <dt>coordinates (x, y, z)</dt><dd className="atg-mono">{site.point.x.toFixed(3)}, {site.point.y.toFixed(3)}, {site.point.z.toFixed(3)}</dd>
            {site.canonicalPoint ? <><dt>canonical [0,100]</dt><dd className="atg-mono">{site.canonicalPoint.x.toFixed(1)}, {site.canonicalPoint.y.toFixed(1)}</dd></> : null}
            <dt>Archimedean height h∞</dt><dd className="atg-mono">{site.archimedeanHeight.toFixed(6)}</dd>
            <dt>placeProxy</dt><dd className="atg-mono">{site.placeProxy} ({site.placeLabel})</dd>
            <dt>stratum</dt><dd>{site.stratum}</dd>
            {site.rid ? <><dt>rid</dt><dd className="atg-mono">{site.rid}</dd></> : null}
            <dt>basisCid</dt><dd className="atg-mono">{layout.basisCid ?? '—'}</dd>
          </dl>
        </>
      ) : null}
      {factors.length > 0 ? (
        <>
          <h3>Connected tensor factors</h3>
          <ul className="atg-factor-list">
            {factors.map((f) => (
              <li key={f.id}>
                <strong>{f.kind}</strong> · mean-width <span className="atg-mono">{f.meanWidth.toFixed(4)}</span> · <span className="atg-mono">{f.formula}</span>
                {f.sampleCount ? ' · samples ' + f.sampleCount : ''} · xy½-perimeter <span className="atg-mono">{f.xyHalfPerimeter.toFixed(4)}</span>
                <br /><span className="atg-hud-muted">{f.siteIds.map((id) => byId.get(id)?.label ?? id).join(' + ')}</span>
                <br /><span className="atg-hud-muted">{f.lossDeclaration}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="atg-badge" title={layout.declaration}>{'ATG-inspired deterministic projection (not a proof)'}</p>
      <nav aria-label="Deep links">
        <a href={props.viewerHref}>Open in viewer</a> · <a href="/ontology/workbench">Workbench</a> · <a href="/ontology/graph">Graph JSON</a>
        {layout.basisCid ? <> · <a href={'/ontology/graph?cid=' + encodeURIComponent(layout.basisCid)}>Graph for CID</a></> : null}
        {site?.rid ? <> · <a href={'/ontology/viewer?rid=' + encodeURIComponent(site.rid)}>Viewer (rid)</a></> : null}
        {site?.meta?.wiki_href ? <> · <a href={String(site.meta.wiki_href)}>Open in Object Wiki →</a></> : null}
      </nav>
    </aside>
  );
}

export function AtgObservatory(props: {
  layout: AtgLayout;
  onModeChange?: (mode: AtgLayoutMode) => void;
  extraControls?: ReactElement;
  topExtra?: ReactElement;
  viewerHref?: string;
}): ReactElement {
  const [viewMode, setViewMode] = useState<'orbit' | 'plan'>('orbit');
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [showHulls, setShowHulls] = useState(true);
  const [showArcs, setShowArcs] = useState(true);
  const [showDropPins, setShowDropPins] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [visibleKinds, setVisibleKinds] = useState<Record<string, boolean>>({ connector: true, 'object-type': true, fact: true, subject: true, join: true, other: true, 'rdf-subject': true });
  const [selectedSite, setSelectedSite] = useState<AtgSite | null>(null);
  const [selectedFactor, setSelectedFactor] = useState<AtgFactor | null>(null);
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const layout = props.layout;
  const useSvg = webGlFailed || (typeof window !== 'undefined' && !isWebGlAvailable());
  const onSelect = (site: AtgSite | null, factor: AtgFactor | null) => {
    setSelectedSite(site); setSelectedFactor(factor);
    if (site || factor) setDrawerOpen(true);
  };
  const toggleKind = (kind: string) => setVisibleKinds((v) => ({ ...v, [kind]: v[kind] === false ? true : false }));
  return (
    <div className="atg-observatory" data-testid="atg-observatory" data-atg-mode={layout.mode} key={resetKey}>
      <div className="atg-topbar atg-glass">
        <div className="atg-toprow">
        <strong>Yataverse ATG Ontology Observatory</strong>
        <span className="atg-hud-muted atg-mono">{layout.basisCid ?? layout.rid ?? ''}</span>
        <span className="atg-badge" title={layout.declaration}>{'ATG-inspired deterministic projection (not a proof)'}</span>
        <span className="atg-spacer" />
          {props.extraControls}
        </div>
        {props.topExtra ? <div className="atg-toprow">{props.topExtra}</div> : null}
              <div className="atg-telemetry atg-glass" data-testid="atg-telemetry">
        <span>sites <b>{layout.stats.siteCount}</b></span>
        <span>factors <b>{layout.stats.factorCount}</b></span>
        <span>total mean-width <b className="atg-mono">{layout.stats.totalMeanWidth.toFixed(2)}</b></span>
        <span>max hull <b className="atg-mono">{layout.stats.maxFactorMeanWidth.toFixed(2)}</b></span>
        {layout.relaxation ? <span>relaxed <b className="atg-mono">{layout.relaxation.relaxedTotalMeanWidth.toFixed(2)}</b> ({layout.relaxation.iterationCount} iters)</span> : null}
        <span title={layout.lossDeclaration}>loss: {layout.method}</span>
      </div>
      </div>

      <div className="atg-canvas" data-testid="atg-canvas">
        {useSvg ? (
          <AtgSvgFallback layout={layout} />
        ) : (
          <AtgDeckCanvas
            layout={layout} viewMode={viewMode} autoOrbit={autoOrbit && !prefersReducedMotion()}
            showHulls={showHulls} showArcs={showArcs} showDropPins={showDropPins} showLabels={showLabels}
            visibleKinds={visibleKinds} selectedId={selectedSite?.id ?? selectedFactor?.siteIds[0] ?? null}
            onSelect={onSelect} onWebGlUnavailable={() => setWebGlFailed(true)}
          />
        )}
      </div>
      {drawerOpen ? (
        <AtgInspector site={selectedSite} factor={selectedFactor} layout={layout} viewerHref={props.viewerHref ?? '/ontology/viewer'} />
      ) : null}
      <div className="atg-dock atg-glass" data-testid="atg-dock" aria-label="Layout dock">
        <div className="atg-dock-group" role="group" aria-label="Layout mode">
          {ATG_LAYOUT_MODES.map((m) => (
            <button key={m} type="button" className={layout.mode === m ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={layout.mode === m}
              onClick={() => props.onModeChange?.(m)}>{MODE_LABELS[m] ?? m}</button>
          ))}
        </div>
        <div className="atg-dock-group" role="group" aria-label="View">
          <button type="button" className={viewMode === 'orbit' ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={viewMode === 'orbit'} onClick={() => setViewMode('orbit')}>3D Orbit</button>
          <button type="button" className={viewMode === 'plan' ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={viewMode === 'plan'} onClick={() => setViewMode('plan')}>2D Plan</button>
          <button type="button" className={autoOrbit ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={autoOrbit} onClick={() => setAutoOrbit((v) => !v)}>Auto-Orbit</button>
          <button type="button" className="atg-pill" onClick={() => setResetKey((k) => k + 1)}>Reset View</button>
        </div>
        <div className="atg-dock-group" role="group" aria-label="Layers">
          <button type="button" className={showHulls ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={showHulls} onClick={() => setShowHulls((v) => !v)}>Hulls</button>
          <button type="button" className={showArcs ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={showArcs} onClick={() => setShowArcs((v) => !v)}>Arcs</button>
          <button type="button" className={showDropPins ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={showDropPins} onClick={() => setShowDropPins((v) => !v)}>Drop Pins</button>
          <button type="button" className={showLabels ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={showLabels} onClick={() => setShowLabels((v) => !v)}>Labels</button>
          <button type="button" className={visibleKinds.connector !== false ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={visibleKinds.connector !== false} onClick={() => toggleKind('connector')}>Connectors</button>
          <button type="button" className={visibleKinds['object-type'] !== false ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={visibleKinds['object-type'] !== false} onClick={() => toggleKind('object-type')}>Object Types</button>
          <button type="button" className={visibleKinds.fact !== false ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={visibleKinds.fact !== false} onClick={() => toggleKind('fact')}>Facts</button>
          <button type="button" className={drawerOpen ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={drawerOpen} onClick={() => setDrawerOpen((v) => !v)}>Inspector</button>
        </div>
      </div>
    </div>
  );
}
