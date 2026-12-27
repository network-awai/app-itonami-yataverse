// AWAI-4615 + AWAI-4700: Yataverse ATG Ontology Observatory (React 19 + deck.gl 9.4.2).
// Sumi & Washi drafting paper default + Night Ink toggle, vivid jewel domain nodes,
// single 42px top bar (portaled into SpaShellContext when inside the unified SPA),
// compact bottom-left mode switcher + Layers popover, and collapsible Inspector.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { ATG_LAYOUT_MODES, type AtgLayoutMode } from '../../../ontology/atg-layout/atg-layout.mts';
import { useSpaShell } from '../spa/shell-context.js';
import { AtgSvgFallback } from './svg.js';
import { jewelColorForSite, type YataverseTheme } from './theme.mjs';
import { factorColor, type AtgEdge, type AtgFactor, type AtgLayout, type AtgSite } from './types.mjs';
import { boundingSphere, computeOrbitFitZoom, displayLabelTruncated, layoutLabelBoxes, ATG_WORLD_RADIUS } from './view-fit.mjs';

export const ATG_MODES = ATG_LAYOUT_MODES;

let cachedWebGlAvailable: boolean | null = null;

export function isWebGlAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  if (cachedWebGlAvailable !== null) return cachedWebGlAvailable;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    const ok = !!gl;
    try {
      (gl as { getExtension?: (name: string) => { loseContext?: () => void } | null } | null)
        ?.getExtension?.('WEBGL_lose_context')
        ?.loseContext?.();
    } catch { /* best-effort context release */ }
    cachedWebGlAvailable = ok;
    return ok;
  } catch {
    cachedWebGlAvailable = false;
    return false;
  }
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

function atgFrameR(layout: AtgLayout): number {
  const pts = layout.sites.map((s) => s.point);
  const sphere = boundingSphere(pts);
  return Math.max(sphere.radius * 1.12, ATG_WORLD_RADIUS * 0.7);
}

function fitTarget(layout: AtgLayout): { center: [number, number, number]; radius: number } {
  const sphere = boundingSphere(layout.sites.map((s) => s.point));
  return { center: [sphere.center.x, sphere.center.y, sphere.center.z], radius: sphere.radius };
}

export function AtgDeckCanvas(props: {
  layout: AtgLayout;
  theme?: YataverseTheme;
  viewMode: 'orbit' | 'plan';
  autoOrbit: boolean;
  showHulls: boolean; showArcs: boolean; showDropPins: boolean; showLabels: boolean;
  visibleKinds: Record<string, boolean>;
  selectedId: string | null;
  onSelect: (site: AtgSite | null, factor: AtgFactor | null) => void;
  onWebGlUnavailable: () => void;
}): ReactElement {
  const theme: YataverseTheme = props.theme ?? 'paper';
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [DeckGLComponent, setDeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [layersModule, setLayersModule] = useState<DeckLayers | null>(null);
  const [viewsModule, setViewsModule] = useState<Record<string, unknown> | null>(null);
  const [orbit, setOrbit] = useState<number>(-28);
  const [size, setSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? Math.max(360, window.innerHeight - 42) : 760,
  }));
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = hostRef.current;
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
    const isNight = theme === 'night';
    const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
    const visibleSites = layout.sites.filter((s) => props.visibleKinds[s.kind] !== false);
    const selected = props.selectedId ? byId.get(props.selectedId) : undefined;
    const built: unknown[] = [];
    const LineLayer = L.LineLayer; const PathLayer = L.PathLayer;
    const ScatterplotLayer = L.ScatterplotLayer; const TextLayer = L.TextLayer;
    const SolidPolygonLayer = L.SolidPolygonLayer; const PolygonLayer = L.PolygonLayer;
    const frameR = Math.max(60, Math.round(atgFrameR(layout)));

    // 1. Base drafting plane: axes + concentric Hilbert rings.
    if (LineLayer) {
      const R = frameR;
      const rings = [0.28, 0.52, 0.78, 1.0].map((f) => R * f).map((r) => {
        const segs: number[][] = [];
        for (let i = 0; i < 64; i++) {
          const a1 = (2 * Math.PI * i) / 64; const a2 = (2 * Math.PI * (i + 1)) / 64;
          segs.push([Math.cos(a1) * r, Math.sin(a1) * r, 0, Math.cos(a2) * r, Math.sin(a2) * r, 0]);
        }
        return segs;
      });
      const ringData = rings.flat().map((seg, i) => ({ from: [seg[0], seg[1], seg[2]], to: [seg[3], seg[4], seg[5]], i }));
      built.push(new LineLayer({
        id: 'atg-reference-plane',
        data: [
          { from: [-R, 0, 0], to: [R, 0, 0] },
          { from: [0, -R, 0], to: [0, R, 0] },
          ...ringData.map((d) => ({ from: d.from, to: d.to })),
        ],
        getSourcePosition: (d: { from: number[] }) => d.from,
        getTargetPosition: (d: { to: number[] }) => d.to,
        getColor: isNight ? [113, 113, 122, 65] : [176, 169, 154, 130],
        getWidth: 1,
        widthUnits: 'pixels',
      }));
    }

    // 2. Tensor convex-hull cells.
    if (props.showHulls && SolidPolygonLayer) {
      const hullFactors = layout.factors.filter((f) => f.hull2d.length >= 3);
      built.push(new SolidPolygonLayer({
        id: 'atg-hull-fill',
        data: hullFactors,
        getPolygon: (f: AtgFactor) => f.hull2d.map((p) => [p.x, p.y, f.centroid.z]),
        getFillColor: (f: AtgFactor) => {
          const c = factorColor(f, theme);
          const hot = selected && f.siteIds.includes(selected.id);
          return [c[0], c[1], c[2], hot ? (isNight ? 95 : 58) : selected ? 10 : c[3]];
        },
        pickable: true,
        onClick: (info: { object?: AtgFactor }) => {
          if (info.object) props.onSelect(byId.get(info.object.siteIds[0]!) ?? null, info.object);
        },
      }));
      if (PolygonLayer) {
        built.push(new PolygonLayer({
          id: 'atg-hull-rim',
          data: hullFactors,
          getPolygon: (f: AtgFactor) => f.hull2d.map((p) => [p.x, p.y, f.centroid.z]),
          getLineColor: (f: AtgFactor) => {
            const hot = selected && f.siteIds.includes(selected.id);
            if (hot) return isNight ? [249, 115, 22, 235] : [185, 56, 21, 235];
            return isNight ? [113, 113, 122, 115] : [140, 133, 120, 165];
          },
          getLineWidth: 1.2,
          lineWidthUnits: 'pixels',
          filled: false,
          stroked: true,
        }));
      }
    }

    // 3. Height drop-pins.
    if (props.showDropPins && LineLayer) {
      built.push(new LineLayer({
        id: 'atg-drop-pins',
        data: visibleSites,
        getSourcePosition: (s: AtgSite) => [s.point.x, s.point.y, 0],
        getTargetPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getColor: isNight ? [113, 113, 122, 95] : [120, 113, 108, 115],
        getWidth: 1,
        widthUnits: 'pixels',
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
        id: 'atg-tensor-wires',
        data: arcs,
        getPath: (d: { path: number[][] }) => d.path,
        getColor: (d: { edge: AtgEdge }) => {
          const hot = selected && (d.edge.from === selected.id || d.edge.to === selected.id);
          const isAccent = d.edge.kind === 'delta' || d.edge.kind.includes('join') || d.edge.kind.includes('match');
          if (isAccent) {
            return isNight
              ? [251, 191, 36, hot ? 255 : selected ? 50 : 210]
              : [185, 56, 21, hot ? 255 : selected ? 45 : 200];
          }
          return isNight
            ? [161, 161, 170, hot ? 245 : selected ? 35 : 135]
            : [87, 83, 78, hot ? 245 : selected ? 35 : 135];
        },
        getWidth: (d: { edge: AtgEdge }) => (d.edge.kind === 'delta' ? 2.4 : 1.35),
        widthUnits: 'pixels',
        pickable: true,
        onClick: (info: { object?: { edge: AtgEdge } }) => {
          const ed = info.object?.edge;
          if (ed) props.onSelect(byId.get(ed.from) ?? null, layout.factors.find((f) => f.siteIds.includes(ed.from) && f.siteIds.includes(ed.to)) ?? null);
        },
      }));
    }

    // 5. Vivid jewel domain nodes (zero gray nodes on Paper or Night).
    if (ScatterplotLayer) {
      built.push(new ScatterplotLayer({
        id: 'atg-halo',
        data: visibleSites,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getRadius: (s: AtgSite) => 11 + Math.min(8, s.degree * 1.1),
        radiusUnits: 'pixels',
        getFillColor: (s: AtgSite) => {
          const c = jewelColorForSite(s, theme).rgb;
          return [c[0], c[1], c[2], selected && selected.id !== s.id ? 14 : isNight ? 52 : 34];
        },
        billboard: true,
        pickable: false,
      }));
      built.push(new ScatterplotLayer({
        id: 'atg-sites',
        data: visibleSites,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getRadius: (s: AtgSite) => 6 + Math.min(4.5, s.degree * 0.65),
        radiusUnits: 'pixels',
        getFillColor: (s: AtgSite) => {
          const c = jewelColorForSite(s, theme).rgb;
          return selected && selected.id !== s.id ? [c[0], c[1], c[2], 105] : c;
        },
        getLineColor: (s: AtgSite) => {
          if (selected?.id === s.id) return isNight ? [255, 255, 255, 255] : [22, 22, 20, 255];
          return isNight ? [11, 13, 18, 220] : [247, 245, 240, 240];
        },
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: (s: AtgSite) => (selected?.id === s.id ? 2.6 : 1.5),
        billboard: true,
        pickable: true,
        onClick: (info: { object?: AtgSite }) => {
          if (info.object) props.onSelect(info.object, layout.factors.find((f) => f.siteIds.includes(info.object!.id)) ?? null);
        },
      }));
      built.push(new ScatterplotLayer({
        id: 'atg-floor-anchors',
        data: visibleSites,
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, 0],
        getRadius: 2.8,
        radiusUnits: 'pixels',
        getFillColor: (s: AtgSite) => {
          const c = jewelColorForSite(s, theme).rgb;
          return [c[0], c[1], c[2], 185];
        },
        billboard: true,
        pickable: false,
      }));
    }

    // 6. Labels: show all sites when <= 36 or when no connector/object-type/subject exists.
    if (props.showLabels && TextLayer) {
      const hasPrimary = visibleSites.some((s) => s.kind === 'connector' || s.kind === 'object-type' || s.kind === 'subject');
      const labeledAll = visibleSites.length <= 36 || !hasPrimary
        ? visibleSites
        : visibleSites.filter((s) => s.kind === 'connector' || s.kind === 'object-type' || s.kind === 'subject' || selected?.id === s.id);
      const labelBoxes = labeledAll.map((s) => ({
        id: s.id,
        kind: s.kind,
        degree: s.degree,
        box: { x: size.w / 2 + s.point.x * 0.45, y: size.h / 2 - s.point.y * 0.45, w: 118, h: 18 },
      }));
      const keptLabels = layoutLabelBoxes(labelBoxes);
      const labeled = labeledAll.length <= 12
        ? labeledAll
        : labeledAll.filter((s) => s.id === selected?.id || keptLabels.has(s.id));
      built.push(new TextLayer({
        id: 'atg-labels',
        data: labeled,
        characterSet: 'auto',
        getPosition: (s: AtgSite) => [s.point.x, s.point.y, s.point.z],
        getText: (s: AtgSite) => displayLabelTruncated(s.label, s.id, 18),
        getSize: 11.5,
        sizeUnits: 'pixels',
        getColor: isNight ? [244, 244, 245, 255] : [22, 22, 20, 255],
        background: true,
        getBackgroundColor: isNight ? [17, 19, 24, 215] : [247, 245, 240, 232],
        backgroundPadding: [4, 2, 4, 2],
        getPixelOffset: [10, -12],
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontWeight: 500,
      }));
    }
    return built;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [DeckGLComponent, layersModule, props.layout, theme, props.viewMode, props.showHulls, props.showArcs, props.showDropPins, props.showLabels, props.visibleKinds, props.selectedId, size.w, size.h]);

  const fit = fitTarget(props.layout);
  const fitZoom = computeOrbitFitZoom(size.w, size.h, fit.radius, 0.64);
  const clearColor: [number, number, number, number] = theme === 'night'
    ? [0.043, 0.051, 0.071, 1]
    : [0.949, 0.937, 0.906, 1];

  if (!DeckGLComponent) {
    return (
      <div ref={hostRef} style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <p data-testid="atg-loading" className="atg-hud-muted">Loading ATG tensor space…</p>
      </div>
    );
  }

  const Deck = DeckGLComponent;
  const OrbitView = (viewsModule?.OrbitView ?? viewsModule?.default) as unknown;
  const OrthographicView = viewsModule?.OrthographicView as unknown;
  const deckProps: Record<string, unknown> = {
    layers,
    controller: true,
    width: '100%',
    height: '100%',
    getCursor: ({ isHovering }: { isHovering: boolean }) => (isHovering ? 'pointer' : 'grab'),
    parameters: { clearColor },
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

  return (
    <div ref={hostRef} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <Deck {...deckProps} />
    </div>
  );
}

const MODE_LABELS: Record<string, string> = {
  'hilbert-3d': 'Hilbert 3D',
  'mean-width-relaxed': 'Relaxed',
  'adelic-shells': 'Adelic',
  'layered-tensor': 'Strata',
};

export function AtgInspector(props: {
  site: AtgSite | null;
  factor: AtgFactor | null;
  layout: AtgLayout;
  theme?: YataverseTheme;
  viewerHref: string;
  onClose?: () => void;
}): ReactElement {
  const { site, factor, layout } = props;
  const theme: YataverseTheme = props.theme ?? 'paper';
  if (!site && !factor) {
    return (
      <aside className="atg-drawer" data-testid="atg-inspector" aria-label="ATG inspector">
        <div className="atg-drawer-head">
          <span className="atg-drawer-kicker">Inspector</span>
          {props.onClose ? <button type="button" className="atg-icon-close" aria-label="Close inspector" onClick={props.onClose}>×</button> : null}
        </div>
        <p className="atg-hud-muted">Select any site or tensor factor to inspect coordinates, height h∞, and mean-width cost.</p>
        <p className="atg-badge" title={layout.declaration}>ATG-inspired deterministic projection (not a proof)</p>
      </aside>
    );
  }
  const factors = site ? layout.factors.filter((f) => f.siteIds.includes(site.id)) : factor ? [factor] : [];
  const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
  const dotHex = site ? jewelColorForSite(site, theme).hex : '#b93815';
  const wikiHref = site?.meta?.['wiki_href'] ? String(site.meta['wiki_href']) : null;
  return (
    <aside className="atg-drawer" data-testid="atg-inspector" aria-label="ATG inspector">
      <div className="atg-drawer-head">
        <span className="atg-drawer-kicker">{site ? 'Selected Site' : 'Tensor Factor'}</span>
        {props.onClose ? <button type="button" className="atg-icon-close" aria-label="Close inspector" onClick={props.onClose}>×</button> : null}
      </div>
      <h2>{site?.label ?? factor?.kind ?? 'Tensor factor'}</h2>
      {site ? (
        <>
          <p style={{ margin: '0.25rem 0 0.4rem' }}>
            <span className="atg-dot" style={{ background: dotHex }} />
            <span className="atg-mono">{site.kind}{site.lifecycle ? ' · ' + site.lifecycle : ''} · deg {site.degree}</span>
          </p>
          <dl>
            <dt>coords</dt><dd className="atg-mono">({site.point.x.toFixed(1)}, {site.point.y.toFixed(1)}, {site.point.z.toFixed(1)})</dd>
            {site.canonicalPoint ? <><dt>canonical</dt><dd className="atg-mono">{site.canonicalPoint.x.toFixed(1)}, {site.canonicalPoint.y.toFixed(1)}</dd></> : null}
            <dt>height h∞</dt><dd className="atg-mono">{site.archimedeanHeight.toFixed(4)}</dd>
            <dt>place</dt><dd className="atg-mono">{site.placeProxy} ({site.placeLabel})</dd>
            <dt>stratum</dt><dd>{site.stratum}</dd>
            {site.rid ? <><dt>rid</dt><dd className="atg-mono">{site.rid}</dd></> : null}
            <dt>basisCid</dt><dd className="atg-mono">{layout.basisCid ?? '—'}</dd>
          </dl>
        </>
      ) : null}
      {factors.length > 0 ? (
        <>
          <h3>Connected Tensor Factors</h3>
          <ul className="atg-factor-list">
            {factors.slice(0, 6).map((f) => (
              <li key={f.id}>
                <strong>{f.kind}</strong> · w <span className="atg-mono">{f.meanWidth.toFixed(2)}</span> · <span className="atg-mono">{f.formula}</span>
                <br /><span className="atg-hud-muted">{f.siteIds.map((id) => byId.get(id)?.label ?? id).join(' + ')}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {wikiHref ? (
        <a className="atg-inspector-cta" href={wikiHref}>Open in Object Wiki →</a>
      ) : null}
      <nav aria-label="Deep links" style={{ marginTop: '0.6rem', paddingTop: '0.5rem', borderTop: '1px solid var(--yv-rule, #d9d4c7)', fontSize: '0.75rem' }}>
        <a href={props.viewerHref}>Observatory</a> · <a href="/ontology/workbench">Workbench</a> · <a href="/ontology/graph">Graph JSON</a>
        {layout.basisCid ? <> · <a href={'/ontology/graph?cid=' + encodeURIComponent(layout.basisCid)}>CID Graph</a></> : null}
      </nav>
    </aside>
  );
}

export function AtgObservatory(props: {
  layout: AtgLayout;
  onModeChange?: (mode: AtgLayoutMode) => void;
  headerControls?: ReactNode;
  extraControls?: ReactNode;
  bottomCenter?: ReactNode;
  extraMenuItems?: ReactNode;
  viewerHref?: string;
}): ReactElement {
  const shell = useSpaShell();
  const theme = shell.theme;
  const [viewMode, setViewMode] = useState<'orbit' | 'plan'>('orbit');
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [showHulls, setShowHulls] = useState(true);
  const [showArcs, setShowArcs] = useState(true);
  const [showDropPins, setShowDropPins] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [visibleKinds, setVisibleKinds] = useState<Record<string, boolean>>({
    connector: true,
    'object-type': true,
    fact: true,
    subject: true,
    join: true,
    other: true,
    'rdf-subject': true,
  });
  const [selectedSite, setSelectedSite] = useState<AtgSite | null>(null);
  const [selectedFactor, setSelectedFactor] = useState<AtgFactor | null>(null);
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const layout = props.layout;
  const useSvg = webGlFailed || (typeof window !== 'undefined' && !isWebGlAvailable());
  const controls = props.headerControls ?? props.extraControls;

  const onSelect = (site: AtgSite | null, factor: AtgFactor | null) => {
    setSelectedSite(site);
    setSelectedFactor(factor);
    if (site || factor) setDrawerOpen(true);
  };
  const toggleKind = (kind: string) => setVisibleKinds((v) => ({ ...v, [kind]: v[kind] === false ? true : false }));

  const portaledControls = shell.inSpaShell && shell.headerRightTarget && controls
    ? createPortal(controls, shell.headerRightTarget)
    : null;

  return (
    <div className="atg-observatory" data-testid="atg-observatory" data-atg-mode={layout.mode} data-theme={theme} key={resetKey}>
      {portaledControls}
      {!shell.inSpaShell ? (
        <div className="atg-standalone-bar">
          <strong>Yataverse Observatory</strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>{controls}</div>
        </div>
      ) : null}

      <div className="atg-canvas" data-testid="atg-canvas">
        {useSvg ? (
          <AtgSvgFallback layout={layout} theme={theme} />
        ) : (
          <AtgDeckCanvas
            layout={layout}
            theme={theme}
            viewMode={viewMode}
            autoOrbit={autoOrbit && !prefersReducedMotion()}
            showHulls={showHulls}
            showArcs={showArcs}
            showDropPins={showDropPins}
            showLabels={showLabels}
            visibleKinds={visibleKinds}
            selectedId={selectedSite?.id ?? selectedFactor?.siteIds[0] ?? null}
            onSelect={onSelect}
            onWebGlUnavailable={() => setWebGlFailed(true)}
          />
        )}
      </div>

      {drawerOpen ? (
        <AtgInspector
          site={selectedSite}
          factor={selectedFactor}
          layout={layout}
          theme={theme}
          viewerHref={props.viewerHref ?? '/ontology/viewer'}
          onClose={() => setDrawerOpen(false)}
        />
      ) : null}

      <div className="atg-dock" data-testid="atg-dock" aria-label="Layout dock">
        <div role="group" aria-label="Layout mode" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.12rem' }}>
          {ATG_LAYOUT_MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={layout.mode === m ? 'atg-mode-btn atg-mode-btn-active' : 'atg-mode-btn'}
              aria-pressed={layout.mode === m}
              onClick={() => props.onModeChange?.(m)}
            >
              {MODE_LABELS[m] ?? m}
            </button>
          ))}
        </div>
        <span className="atg-dock-sep" aria-hidden="true" />
        <button
          type="button"
          className={viewMode === 'orbit' ? 'atg-mode-btn atg-mode-btn-active' : 'atg-mode-btn'}
          aria-pressed={viewMode === 'orbit'}
          onClick={() => setViewMode('orbit')}
        >
          3D
        </button>
        <button
          type="button"
          className={viewMode === 'plan' ? 'atg-mode-btn atg-mode-btn-active' : 'atg-mode-btn'}
          aria-pressed={viewMode === 'plan'}
          onClick={() => setViewMode('plan')}
        >
          2D
        </button>
        <span className="atg-dock-sep" aria-hidden="true" />
        <div className="atg-layers-wrap">
          <button
            type="button"
            className={layersOpen ? 'atg-mode-btn atg-mode-btn-active' : 'atg-mode-btn'}
            aria-expanded={layersOpen}
            data-testid="layers-popover-toggle"
            onClick={() => setLayersOpen((v) => !v)}
          >
            Layers ▾
          </button>
          {layersOpen ? (
            <div className="atg-layers-popover" data-testid="layers-popover" role="dialog" aria-label="Layer and view options">
              <div className="atg-popover-section">
                <p className="atg-popover-label">Geometry</p>
                <div className="atg-popover-grid">
                  <label className="atg-popover-check"><input type="checkbox" checked={showHulls} onChange={() => setShowHulls((v) => !v)} /> Hulls</label>
                  <label className="atg-popover-check"><input type="checkbox" checked={showArcs} onChange={() => setShowArcs((v) => !v)} /> Arcs</label>
                  <label className="atg-popover-check"><input type="checkbox" checked={showDropPins} onChange={() => setShowDropPins((v) => !v)} /> Drop Pins</label>
                  <label className="atg-popover-check"><input type="checkbox" checked={showLabels} onChange={() => setShowLabels((v) => !v)} /> Labels</label>
                </div>
              </div>
              <div className="atg-popover-section">
                <p className="atg-popover-label">Site Kinds</p>
                <div className="atg-popover-grid">
                  <label className="atg-popover-check"><input type="checkbox" checked={visibleKinds.connector !== false} onChange={() => toggleKind('connector')} /> Connectors</label>
                  <label className="atg-popover-check"><input type="checkbox" checked={visibleKinds['object-type'] !== false} onChange={() => toggleKind('object-type')} /> Types</label>
                  <label className="atg-popover-check"><input type="checkbox" checked={visibleKinds.fact !== false} onChange={() => toggleKind('fact')} /> Facts</label>
                  <label className="atg-popover-check"><input type="checkbox" checked={visibleKinds.other !== false} onChange={() => toggleKind('other')} /> Domains</label>
                </div>
              </div>
              <div className="atg-popover-section">
                <div className="atg-popover-actions">
                  <button type="button" className={autoOrbit ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={autoOrbit} onClick={() => setAutoOrbit((v) => !v)}>Auto-Orbit</button>
                  <button type="button" className="atg-pill" onClick={() => setResetKey((k) => k + 1)}>Reset View</button>
                  <button type="button" className={drawerOpen ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={drawerOpen} onClick={() => { setDrawerOpen((v) => !v); setLayersOpen(false); }}>Inspector</button>
                </div>
              </div>
              {props.extraMenuItems ? (
                <div className="atg-popover-section">{props.extraMenuItems}</div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {props.bottomCenter ? (
        <div className="atg-bottom-center">{props.bottomCenter}</div>
      ) : null}
    </div>
  );
}
