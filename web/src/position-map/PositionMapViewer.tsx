// AWAI-4615 (+ AWAI-4234): Yataverse Ontology positioning-map viewer upgraded
// to the shared dark ATG observatory (React 19 + deck.gl 9.4.2 OrbitView,
// ATG layout engine, convex-hull factor overlay, SVG fallback).
// Read-only, presentation-only (Data != Authority). Canonical map schema:
// ontology/position-map/position-map.mts; layout: ontology/atg-layout/atg-layout.mts.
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
import { AtgObservatory } from '../atg/observatory.js';
import { AtgSvgFallback } from '../atg/svg.js';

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

export function isWebGlAvailable(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch { return false; }
}

// Legacy-compatible 2D SVG string renderer (kept for existing callers/tests).
// The dark ATG SVG fallback below is the default presentation.
export function renderPositionMapSvgString(map: PositionMap, axisSetRef?: string): string {
  const projection = positionMapProjection(map, axisSetRef ?? map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 640; const H = 420; const pad = 48;
  const sx = (x: number) => pad + (x / 100) * (W - pad * 2);
  const sy = (y: number) => H - pad - (y / 100) * (H - pad * 2);
  const points = projection.points.map((pt) => '<circle cx="' + sx(pt.x).toFixed(1) + '" cy="' + sy(pt.y).toFixed(1) + '" r="5" fill="' + (pt.lifecycle === 'proposed' ? '#b45309' : '#1d4ed8') + '" data-rid="' + esc(pt.rid) + '" data-subject-id="' + esc(pt.subjectId) + '"><title>' + esc(pt.label) + ' (' + esc(pt.lifecycle) + ')</title></circle><text x="' + (sx(pt.x) + 7).toFixed(1) + '" y="' + (sy(pt.y) - 6).toFixed(1) + '" font-size="11">' + esc(pt.label) + '</text>').join('');
  const lines = map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid).map((v) => '<line x1="' + sx(v.accepted.x) + '" y1="' + sy(v.accepted.y) + '" x2="' + sx(v.proposed.x) + '" y2="' + sy(v.proposed.y) + '" stroke="#b45309" stroke-width="1.5" stroke-dasharray="4 3"/>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(map.title) + ' positioning map (SVG fallback)"><rect width="' + W + '" height="' + H + '" fill="#ffffff" stroke="#cbd5e1"/><line x1="' + pad + '" y1="' + sy(0) + '" x2="' + (W - pad) + '" y2="' + sy(0) + '" stroke="#94a3b8"/><line x1="' + sx(0) + '" y1="' + pad + '" x2="' + sx(0) + '" y2="' + (H - pad) + '" stroke="#94a3b8"/>' + lines + points + '<text x="' + pad + '" y="' + (H - 12) + '" font-size="11">' + esc(projection.xAxis.lowLabel) + ' \u2192 ' + esc(projection.xAxis.highLabel) + '</text><text x="' + pad + '" y="' + (pad - 8) + '" font-size="11">' + esc(projection.yAxis.lowLabel) + ' \u2192 ' + esc(projection.yAxis.highLabel) + '</text></svg>';
}

// Server-side (worker) fallback renderer: same geometry without a browser DOM.
export function renderPositionMapSvgFallback(body: Record<string, unknown>): string {
  const map = body as unknown as PositionMap;
  const axisSetRid = typeof body.defaultAxisSetRid === 'string' ? body.defaultAxisSetRid : map.defaultAxisSetRid;
  return renderPositionMapSvgString(map, axisSetRid);
}

// Legacy-compatible deck canvas placeholder (kept as named export for callers;
// the observatory in the app component is the default surface).
export function PositionMapDeckCanvas(_props: { readonly map: PositionMap; readonly axisSetRid: string; readonly showAccepted: boolean; readonly showProposed: boolean; readonly showDeltas: boolean; readonly onSelect: (point: PositionMapAdapterPoint) => void; readonly onWebGlUnavailable: () => void }) {
  const [DeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  if (!DeckGLComponent) return <p data-testid="position-map-loading">Loading positioning map\u2026</p>;
  return null;
}

export function PositionMapSvgFallbackSvg(props: { readonly map: PositionMap; readonly axisSetRid: string }) {
  const layout = buildAtgLayout({ positionMap: props.map, axisSetRef: props.axisSetRid, mode: 'hilbert-3d' });
  return (<div data-testid="position-map-svg-fallback"><AtgSvgFallback layout={layout} /></div>);
}

export function PositionMapViewerApp(props: PositionMapViewerProps) {
  const map = props.map ?? canonicalPositionMap;
  const initialRid = typeof window !== 'undefined' ? ridFromPath(window.location.pathname) : null;
  const [selectedMapRid, setSelectedMapRid] = useState<string>(initialRid ?? map.rid);
  const [axisSetRid, setAxisSetRid] = useState<string>(map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const [mode, setMode] = useState<AtgLayoutMode>('hilbert-3d');
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [catalog, setCatalog] = useState<readonly { rid: string; mapId: string; title: string; label: string }[]>([{ rid: map.rid, mapId: map.mapId, title: map.title, label: map.title }]);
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
  const extraControls = (
    <>
      <label>Map (RID) <select aria-label="Positioning map" value={selectedMapRid} onChange={(e) => setSelectedMapRid(e.target.value)}>
        {catalog.map((entry) => <option key={entry.rid} value={entry.rid}>{entry.label} \u2014 {entry.rid}</option>)}
      </select></label>
      <label>Axes <select aria-label="Axis set" value={axisSetRid} onChange={(e) => setAxisSetRid(e.target.value)}>
        {map.axisSets.map((axisSet) => <option key={axisSet.rid} value={axisSet.rid}>{axisSet.label}</option>)}
      </select></label>
    </>
  );
  return (
    <main data-testid="position-map-viewer">
      <header>
        <h1>{map.title}</h1>
        <p>Canonical positioning map <code>{map.rid}</code> (compat slug <code>{map.mapId}</code>). Read-only assessment data (Data \u2260 Authority).</p>
        <nav aria-label="Ontology views">
          <a href="/ontology/viewer">Ontology Viewer</a> \u00b7 <a href="/ontology/workbench">Workbench</a> \u00b7 <a href="/ontology/sql">SQL</a> \u00b7 <a href="/ontology">Ontology home</a>
        </nav>
      </header>
      <section aria-label="Positioning map canvas">
        <p>X: {projection.xAxis.label} ({projection.xAxis.lowLabel} \u2192 {projection.xAxis.highLabel}) \u00b7 Y: {projection.yAxis.label} ({projection.yAxis.lowLabel} \u2192 {projection.yAxis.highLabel}) \u00b7 Layout: {layout.method} \u2014 {layout.lossDeclaration}</p>
        {useSvg ? (
          <div data-testid="position-map-svg-fallback"><AtgSvgFallback layout={layout} /></div>
        ) : (
          <AtgObservatory layout={layout} onModeChange={setMode} extraControls={extraControls} viewerHref="/ontology/viewer" />
        )}
        {useSvg ? extraControls : null}
      </section>
      <section aria-label="Axis sets and lifecycle">
        <h2>Axis sets &amp; lifecycle</h2>
        <p>Axis set <code>{projection.axisSet.rid}</code>: X {projection.xAxis.label} ({projection.xAxis.lowLabel} \u2192 {projection.xAxis.highLabel}) \u00b7 Y {projection.yAxis.label} ({projection.yAxis.lowLabel} \u2192 {projection.yAxis.highLabel}).</p>
        <ul>
          {map.subjects.map((subject) => (
            <li key={subject.rid}><strong>{subject.label}</strong> ({subject.kind}) \u2014 <code>{subject.rid}</code>
              {subject.targetOntologyRid ? (<> \u00b7 target <code>{subject.targetOntologyRid}</code></>) : null}
              {subject.summary ? (<> \u00b7 {subject.summary}</>) : null}
            </li>
          ))}
        </ul>
        <p>Delta vectors (accepted \u2192 proposed): {map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid).map((v) => v.subjectId + ' dx=' + v.dx + ' dy=' + v.dy + ' d=' + v.distance.toFixed(2)).join(' \u00b7 ') || 'none for this axis set'}</p>
      </section>
      <section aria-label="Evaluation matrices">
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
                    return <td key={criterion.id}>{cell ? (cell.status === 'unknown' ? 'unknown \u2014 ' + (cell.unknownReason ?? '') : cell.status) : 'unknown'}</td>;
                  })}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
      <section aria-label="Design decisions">
        <h2>Design decisions</h2>
        {decisions.map((decision) => (
          <article key={decision.decisionId}>
            <h3>{decision.decisionId}</h3>
            <p>{decision.question}</p>
            <p>Winner: <code>{decision.chosenOptionId}</code> \u00b7 requiresOwner: {String(decision.requiresOwner)} \u00b7 outcome: {decision.outcome} \u00b7 inputsDigest: <code>{decision.inputsDigest}</code> (proposalOnly)</p>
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
      </section>
      <footer><p>Identity separation: <code>rid</code> names resources; <code>basisRefs</code> name content bases ({map.basisRefs.join(', ')}). Bare slugs ({map.mapId}) stay valid compat aliases. Axis-set prefix {AXIS_SET_RID_PREFIX}.</p></footer>
    </main>
  );
}

