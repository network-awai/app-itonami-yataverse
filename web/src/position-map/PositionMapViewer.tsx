// AWAI-4234 + AWAI-4615 + AWAI-4700: Washi & Sumi full-viewport ATG positioning map.
// Axis/Evaluation/DesignDecision controls live cleanly in the top-left corner
// inside the canvas (zero overlap with the 42px top bar or bottom telemetry).
import { useEffect, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import {
  canonicalPositionMap,
  positionMapProjection,
  type PositionMap,
  type PositionMapAdapterPoint,
} from '../../../ontology/position-map/position-map.mts';
import {
  buildAtgLayout,
  atgLayoutProjectionDecision,
  atgRootSurfaceDecision,
  type AtgLayoutMode,
} from '../../../ontology/atg-layout/atg-layout.mts';
import { AtgObservatory, isWebGlAvailable } from '../atg/observatory.js';
import { AtgSvgFallback } from '../atg/svg.js';
import { useSpaShell } from '../spa/shell-context.js';

export interface PositionMapViewerProps {
  readonly map?: PositionMap;
}

const AXIS_SET_RID_PREFIX = 'ri.ontology.yataverse.position-map-axis-set.';

function ridFromPath(pathname: string): string | null {
  const prefix = '/ontology/position-map/';
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (!rest || rest === 'app.js' || rest === 'app.css') return null;
  try { return decodeURIComponent(rest.split('/')[0]!); } catch { return rest.split('/')[0]!; }
}

export function positionMapUrlForRid(rid: string): string {
  return '/ontology/position-map/' + encodeURIComponent(rid);
}

export { isWebGlAvailable };

// Washi & Sumi 2D SVG string renderer (kept for existing callers/tests).
export function renderPositionMapSvgString(map: PositionMap, axisSetRef?: string): string {
  const projection = positionMapProjection(map, axisSetRef ?? map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 640; const H = 420; const pad = 48;
  const sx = (x: number) => pad + (x / 100) * (W - pad * 2);
  const sy = (y: number) => H - pad - (y / 100) * (H - pad * 2);
  const points = projection.points.map((pt) => '<circle cx="' + sx(pt.x).toFixed(1) + '" cy="' + sy(pt.y).toFixed(1) + '" r="5" fill="' + (pt.lifecycle === 'proposed' ? '#b93815' : '#1d4ed8') + '" stroke="#f7f5f0" stroke-width="1.2" data-rid="' + esc(pt.rid) + '" data-subject-id="' + esc(pt.subjectId) + '"><title>' + esc(pt.label) + ' (' + esc(pt.lifecycle) + ')</title></circle><text x="' + (sx(pt.x) + 8).toFixed(1) + '" y="' + (sy(pt.y) - 6).toFixed(1) + '" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#161614">' + esc(pt.label) + '</text>').join('');
  const lines = map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid).map((v) => '<line x1="' + sx(v.accepted.x) + '" y1="' + sy(v.accepted.y) + '" x2="' + sx(v.proposed.x) + '" y2="' + sy(v.proposed.y) + '" stroke="#b93815" stroke-width="1.6" stroke-dasharray="4 3"/>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" data-atg-mode="hilbert-3d" aria-label="' + esc(map.title) + ' positioning map (SVG fallback)"><rect width="' + W + '" height="' + H + '" fill="#f2efe7" stroke="#d9d4c7"/><line x1="' + pad + '" y1="' + sy(0) + '" x2="' + (W - pad) + '" y2="' + sy(0) + '" stroke="#b0a99a"/><line x1="' + sx(0) + '" y1="' + pad + '" x2="' + sx(0) + '" y2="' + (H - pad) + '" stroke="#b0a99a"/>' + lines + points + '<text x="' + pad + '" y="' + (H - 12) + '" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#57534e">' + esc(projection.xAxis.lowLabel) + ' → ' + esc(projection.xAxis.highLabel) + '</text><text x="' + pad + '" y="' + (pad - 10) + '" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#57534e">' + esc(projection.yAxis.lowLabel) + ' → ' + esc(projection.yAxis.highLabel) + '</text></svg>';
}

// Server-side (worker) fallback renderer: same geometry without a browser DOM.
export function renderPositionMapSvgFallback(body: Record<string, unknown>): string {
  const map = body as unknown as PositionMap;
  const axisSetRid = typeof body.defaultAxisSetRid === 'string' ? body.defaultAxisSetRid : map.defaultAxisSetRid;
  return renderPositionMapSvgString(map, axisSetRid);
}

// Legacy-compatible deck canvas placeholder (kept as named export for callers).
export function PositionMapDeckCanvas(_props: { readonly map: PositionMap; readonly axisSetRid: string; readonly showAccepted: boolean; readonly showProposed: boolean; readonly showDeltas: boolean; readonly onSelect: (point: PositionMapAdapterPoint) => void; readonly onWebGlUnavailable: () => void }) {
  const [DeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  if (!DeckGLComponent) return <p data-testid="position-map-loading">Loading positioning map…</p>;
  return null;
}

export function PositionMapSvgFallbackSvg(props: { readonly map: PositionMap; readonly axisSetRid: string }) {
  const layout = buildAtgLayout({ positionMap: props.map, axisSetRef: props.axisSetRid, mode: 'hilbert-3d' });
  return (<div data-testid="position-map-svg-fallback"><AtgSvgFallback layout={layout} theme="paper" /></div>);
}

type DrawerTab = 'axes' | 'eval' | 'decisions' | null;

export function PositionMapViewerApp(props: PositionMapViewerProps) {
  const shell = useSpaShell();
  const map = props.map ?? canonicalPositionMap;
  const initialRid = typeof window !== 'undefined' ? ridFromPath(window.location.pathname) : null;
  const [selectedMapRid, setSelectedMapRid] = useState<string>(initialRid ?? map.rid);
  const [axisSetRid, setAxisSetRid] = useState<string>(map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const [mode, setMode] = useState<AtgLayoutMode>('hilbert-3d');
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [tab, setTab] = useState<DrawerTab>(null);
  const [catalog, setCatalog] = useState<readonly { rid: string; mapId: string; title: string; label: string }[]>([
    { rid: map.rid, mapId: map.mapId, title: map.title, label: map.title },
  ]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/ontology/v1/position-maps', { headers: { accept: 'application/json' } });
        if (!res.ok) return;
        const body = await res.json() as { maps?: { rid: string; mapId: string; title: string; label: string }[] };
        if (!cancelled && Array.isArray(body.maps) && body.maps.length > 0) setCatalog(body.maps);
      } catch { }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = positionMapUrlForRid(selectedMapRid);
    if (window.location.pathname !== url) window.history.pushState(null, '', url);
  }, [selectedMapRid]);

  const projection = useMemo(() => positionMapProjection(map, axisSetRid), [map, axisSetRid]);
  const layout = useMemo(() => buildAtgLayout({ positionMap: map, axisSetRef: axisSetRid, mode }), [map, axisSetRid, mode]);
  const decisions = [map.designDecision, ...(map.designDecisions ?? []), atgLayoutProjectionDecision(), atgRootSurfaceDecision()];
  const useSvg = webGlFailed || (typeof window !== 'undefined' && !isWebGlAvailable());

  const headerControls = (
    <>
      <select aria-label="Positioning map" value={selectedMapRid} onChange={(e) => setSelectedMapRid(e.target.value)}>
        {catalog.map((entry) => <option key={entry.rid} value={entry.rid}>{entry.label}</option>)}
      </select>
      <select aria-label="Axis set" value={axisSetRid} onChange={(e) => setAxisSetRid(e.target.value)}>
        {map.axisSets.map((axisSet) => <option key={axisSet.rid} value={axisSet.rid}>{axisSet.label}</option>)}
      </select>
    </>
  );

  const bottomCenter = (
    <div className="atg-sql-capsule atg-sql-capsule-static" data-testid="atg-telemetry">
      <span>Position Map</span>
      <span className="atg-capsule-sep">|</span>
      <span>{projection.axisSet.label}</span>
      <span className="atg-capsule-sep">|</span>
      <span>{layout.stats.siteCount} sites · w = {layout.stats.totalMeanWidth.toFixed(1)}</span>
    </div>
  );

  const toggleTab = (next: Exclude<DrawerTab, null>) => setTab((cur) => (cur === next ? null : next));
  const drawerTabs = (
    <div className="atg-drawer-tabs" data-testid="position-map-drawers">
      <button type="button" className={tab === 'axes' ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-expanded={tab === 'axes'} onClick={() => toggleTab('axes')}>Axis Sets</button>
      <button type="button" className={tab === 'eval' ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-expanded={tab === 'eval'} onClick={() => toggleTab('eval')}>Evaluation Matrix</button>
      <button type="button" className={tab === 'decisions' ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-expanded={tab === 'decisions'} onClick={() => toggleTab('decisions')}>DesignDecisions</button>
      <a className="atg-pill" href="/ontology/kinyu-hojin-map" style={{ textDecoration: 'none' }}>World Map ↗</a>
    </div>
  );

  const drawerPanel = tab ? (
    <section aria-label="Position map details" className="atg-drawer-panel" data-testid="position-map-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
        <span className="atg-drawer-kicker">{tab === 'axes' ? 'Axis Sets' : tab === 'eval' ? 'Evaluation Matrix' : 'DesignDecisions'}</span>
        <button type="button" className="atg-icon-close" aria-label="Close panel" onClick={() => setTab(null)}>×</button>
      </div>
      {tab === 'axes' ? (
        <>
          <h2>Axis sets &amp; lifecycle</h2>
          <p>Axis set <code>{projection.axisSet.rid}</code></p>
          <p>X: {projection.xAxis.label} ({projection.xAxis.lowLabel} → {projection.xAxis.highLabel}) · Y: {projection.yAxis.label} ({projection.yAxis.lowLabel} → {projection.yAxis.highLabel})</p>
          <p>Layout: {layout.method} — {layout.lossDeclaration}</p>
          <p>Canonical positioning map <code>{map.rid}</code> (compat slug <code>{map.mapId}</code>). Read-only assessment data (Data ≠ Authority).</p>
          <nav aria-label="Ontology views"><a href="/ontology/map">Earth Map</a> · <a href="/ontology/viewer">Ontology Viewer</a> · <a href="/ontology/workbench">Workbench</a> · <a href="/ontology">Ontology home</a></nav>
          <ul>
            {map.subjects.map((subject) => (
              <li key={subject.rid}><strong>{subject.label}</strong> ({subject.kind}) — <code>{subject.rid}</code>
                {subject.targetOntologyRid ? (<> · target <code>{subject.targetOntologyRid}</code></>) : null}
                {subject.summary ? (<> · {subject.summary}</>) : null}
              </li>
            ))}
          </ul>
          <p>Delta vectors (accepted → proposed): {map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid).map((v) => v.subjectId + ' dx=' + v.dx + ' dy=' + v.dy + ' d=' + v.distance.toFixed(2)).join(' · ') || 'none for this axis set'}</p>
        </>
      ) : null}
      {tab === 'eval' ? (
        <>
          <h2>Evaluation matrices</h2>
          {map.evaluationMatrices.map((matrix) => (
            <div key={matrix.rid}>
              <h3>{matrix.label} <code>{matrix.rid}</code></h3>
              <table>
                <thead><tr><th>Subject</th>{matrix.criteria.map((c) => <th key={c.id}>{c.label}</th>)}</tr></thead>
                <tbody>
                  {map.subjects.map((subject) => (
                    <tr key={subject.rid}><th>{subject.label}</th>{matrix.criteria.map((criterion) => {
                      const cell = matrix.cells.find((c) => c.subjectRid === subject.rid && c.criterionId === criterion.id);
                      return <td key={criterion.id}>{cell ? (cell.status === 'unknown' ? 'unknown — ' + (cell.unknownReason ?? '') : cell.status) : 'unknown'}</td>;
                    })}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      ) : null}
      {tab === 'decisions' ? (
        <>
          <h2>Design decisions</h2>
          {decisions.map((decision) => (
            <article key={decision.decisionId}>
              <h3>{decision.decisionId}</h3>
              <p>{decision.question}</p>
              <p>Winner: <code>{decision.chosenOptionId}</code> · requiresOwner: {String(decision.requiresOwner)} · outcome: {decision.outcome} · inputsDigest: <code>{decision.inputsDigest}</code> (proposalOnly)</p>
              <table>
                <thead><tr><th>Criterion</th><th>Weight</th><th>Meaning</th></tr></thead>
                <tbody>{decision.criteria.map((c) => <tr key={c.id}><td>{c.id}</td><td>{c.weight}</td><td>{c.meaning}</td></tr>)}</tbody>
              </table>
              <table>
                <thead><tr><th>Option</th><th>Score</th></tr></thead>
                <tbody>{decision.options.map((option) => <tr key={option.id}><td>{option.id}</td><td>{decision.totals.find((t) => t.optionId === option.id)?.total ?? ''}</td></tr>)}</tbody>
              </table>
            </article>
          ))}
          <p>Identity separation: <code>rid</code> names resources; <code>basisRefs</code> name content bases ({map.basisRefs.join(', ')}). Bare slugs ({map.mapId}) stay valid compat aliases. Axis-set prefix {AXIS_SET_RID_PREFIX}.</p>
        </>
      ) : null}
    </section>
  ) : null;

  if (useSvg) {
    return (
      <main data-testid="position-map-viewer" className="atg-page-main">
        <h1>{map.title}</h1>
        <div data-testid="position-map-svg-fallback"><AtgSvgFallback layout={layout} theme={shell.theme} /></div>
        <div style={{ marginTop: '0.8rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>{headerControls}</div>
        <div style={{ marginTop: '0.8rem', position: 'relative' }}>{drawerTabs}</div>
        {drawerPanel}
      </main>
    );
  }
  return (
    <main data-testid="position-map-viewer" className="atg-fullpage">
      <AtgObservatory
        layout={layout}
        onModeChange={setMode}
        headerControls={headerControls}
        bottomCenter={bottomCenter}
        viewerHref="/ontology/viewer"
      />
      {drawerTabs}
      {drawerPanel}
    </main>
  );
}
