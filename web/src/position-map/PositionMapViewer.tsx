// AWAI-4234: Yataverse Ontology positioning-map viewer (React + deck.gl, SVG fallback).
// Read-only, presentation-only (Data != Authority). The canonical map schema lives in
// ontology/position-map/position-map.mts; this component only projects and renders it.
import { useEffect, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import {
  canonicalPositionMap,
  positionMapProjection,
  type PositionMap,
  type PositionMapAdapterPoint,
} from '../../../ontology/position-map/position-map.mts';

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
  return `/ontology/position-map/${encodeURIComponent(rid)}`;
}

export function isWebGlAvailable(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch { return false; }
}

export function renderPositionMapSvgString(map: PositionMap, axisSetRef?: string): string {
  const projection = positionMapProjection(map, axisSetRef ?? map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 640; const H = 420; const pad = 48;
  const sx = (x: number) => pad + (x / 100) * (W - pad * 2);
  const sy = (y: number) => H - pad - (y / 100) * (H - pad * 2);
  const points = projection.points.map((pt) => `<circle cx="${sx(pt.x).toFixed(1)}" cy="${sy(pt.y).toFixed(1)}" r="5" fill="${pt.lifecycle === 'proposed' ? '#b45309' : '#1d4ed8'}" data-rid="${esc(pt.rid)}" data-subject-id="${esc(pt.subjectId)}"><title>${esc(pt.label)} (${esc(pt.lifecycle)})</title></circle><text x="${(sx(pt.x) + 7).toFixed(1)}" y="${(sy(pt.y) - 6).toFixed(1)}" font-size="11">${esc(pt.label)}</text>`).join('');
  const lines = map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid).map((v) => `<line x1="${sx(v.accepted.x)}" y1="${sy(v.accepted.y)}" x2="${sx(v.proposed.x)}" y2="${sy(v.proposed.y)}" stroke="#b45309" stroke-width="1.5" stroke-dasharray="4 3"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(map.title)} positioning map (SVG fallback)"><rect width="${W}" height="${H}" fill="#ffffff" stroke="#cbd5e1"/><line x1="${pad}" y1="${sy(0)}" x2="${W - pad}" y2="${sy(0)}" stroke="#94a3b8"/><line x1="${sx(0)}" y1="${pad}" x2="${sx(0)}" y2="${H - pad}" stroke="#94a3b8"/>${lines}${points}<text x="${pad}" y="${H - 12}" font-size="11">${esc(projection.xAxis.lowLabel)} \u2192 ${esc(projection.xAxis.highLabel)}</text><text x="${pad}" y="${pad - 8}" font-size="11">${esc(projection.yAxis.lowLabel)} \u2192 ${esc(projection.yAxis.highLabel)}</text></svg>`;
}

// Server-side (worker) fallback renderer: same geometry without a browser DOM.
export function renderPositionMapSvgFallback(body: Record<string, unknown>): string {
  const map = body as unknown as PositionMap;
  const axisSetRid = typeof body.defaultAxisSetRid === 'string' ? body.defaultAxisSetRid : map.defaultAxisSetRid;
  return renderPositionMapSvgString(map, axisSetRid);
}

function PositionMapDeckCanvas(props: { readonly map: PositionMap; readonly axisSetRid: string; readonly showAccepted: boolean; readonly showProposed: boolean; readonly showDeltas: boolean; readonly onSelect: (point: PositionMapAdapterPoint) => void; readonly onWebGlUnavailable: () => void }) {
  const [DeckGLComponent, setDeckGLComponent] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [layersModule, setLayersModule] = useState<Record<string, new (props: Record<string, unknown>) => unknown> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [reactModule, layers] = await Promise.all([import('@deck.gl/react'), import('@deck.gl/layers')]);
        if (cancelled) return;
        const Deck = (reactModule as unknown as { DeckGL: ComponentType<Record<string, unknown>> }).DeckGL;
        setDeckGLComponent(() => Deck);
        setLayersModule(layers as unknown as Record<string, new (p: Record<string, unknown>) => unknown>);
      } catch { if (!cancelled) props.onWebGlUnavailable(); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const layers = useMemo(() => {
    if (!DeckGLComponent || !layersModule) return [];
    const ScatterplotLayer = layersModule.ScatterplotLayer;
    const LineLayer = layersModule.LineLayer;
    const TextLayer = layersModule.TextLayer;
    if (!ScatterplotLayer) return [];
    const projection = positionMapProjection(props.map, props.axisSetRid);
    const points = projection.points.filter((p) => (p.lifecycle === 'accepted' ? props.showAccepted : props.showProposed));
    const getPosition = (d: PositionMapAdapterPoint) => [d.x, d.y, 0];
    const axisLines = [
      { from: [0, 0, 0], to: [100, 0, 0] }, { from: [0, 100, 0], to: [100, 100, 0] },
      { from: [0, 0, 0], to: [0, 100, 0] }, { from: [100, 0, 0], to: [100, 100, 0] },
    ];
    const built: unknown[] = [
      new LineLayer({ id: 'axes', data: axisLines, getSourcePosition: (d: { from: number[] }) => d.from, getTargetPosition: (d: { to: number[] }) => d.to, getColor: [148, 163, 184], getWidth: 1 }),
      new ScatterplotLayer({ id: 'accepted', data: points.filter((p) => p.lifecycle === 'accepted'), getPosition, getRadius: 2.2, radiusUnits: 'common', getFillColor: [29, 78, 216, 220], getLineColor: [255, 255, 255], stroked: true, lineWidthUnits: 'pixels', lineWidthMinPixels: 1, pickable: true, onClick: (info: { object?: PositionMapAdapterPoint }) => { if (info.object) props.onSelect(info.object); } }),
      new ScatterplotLayer({ id: 'proposed', data: points.filter((p) => p.lifecycle === 'proposed'), getPosition, getRadius: 2.6, radiusUnits: 'common', getFillColor: [180, 83, 9, 230], getLineColor: [255, 255, 255], stroked: true, lineWidthUnits: 'pixels', lineWidthMinPixels: 1, pickable: true, onClick: (info: { object?: PositionMapAdapterPoint }) => { if (info.object) props.onSelect(info.object); } }),
    ];
    if (props.showDeltas && LineLayer) {
      built.push(new LineLayer({ id: 'deltas', data: props.map.deltaVectors.filter((v) => v.axisSetRid === props.axisSetRid), getSourcePosition: (d: { accepted: { x: number; y: number } }) => [d.accepted.x, d.accepted.y, 0], getTargetPosition: (d: { proposed: { x: number; y: number } }) => [d.proposed.x, d.proposed.y, 0], getColor: [180, 83, 9], getWidth: 2 }));
    }
    if (TextLayer) {
      built.push(new TextLayer({ id: 'labels', data: points, getPosition, getText: (d: PositionMapAdapterPoint) => d.label, getSize: 11, sizeUnits: 'pixels', getColor: [15, 23, 42], getPixelOffset: [8, -8], fontFamily: 'system-ui, sans-serif' }));
      built.push(new TextLayer({ id: 'axis-labels', data: [
        { text: `${projection.xAxis.label}: ${projection.xAxis.lowLabel} \u2192 ${projection.xAxis.highLabel}`, position: [50, -6, 0] },
        { text: `${projection.yAxis.label}: ${projection.yAxis.lowLabel} \u2192 ${projection.yAxis.highLabel}`, position: [50, 106, 0] },
      ], getPosition: (d: { position: number[] }) => d.position, getText: (d: { text: string }) => d.text, getSize: 12, sizeUnits: 'pixels', getColor: [71, 85, 105], fontFamily: 'system-ui, sans-serif' }));
    }
    return built;
  }, [DeckGLComponent, layersModule, props]);
  if (!DeckGLComponent) {
    return <p data-testid="position-map-loading">Loading positioning map\u2026</p>;
  }
  const Deck = DeckGLComponent;
  return (
    <Deck
      layers={layers}
      initialViewState={{ target: [50, 50, 0], zoom: 0, minZoom: -2, maxZoom: 3 }}
      controller={true}
      width="100%"
      height={440}
      getCursor={({ isHovering }: { isHovering: boolean }) => (isHovering ? 'pointer' : 'grab')}
    />
  );
}


// React-rendered SVG fallback (no innerHTML): same geometry as the pure string renderer.
export function PositionMapSvgFallbackSvg(props: { readonly map: PositionMap; readonly axisSetRid: string }) {
  const projection = positionMapProjection(props.map, props.axisSetRid);
  const W = 640; const H = 420; const pad = 48;
  const sx = (x: number) => pad + (x / 100) * (W - pad * 2);
  const sy = (y: number) => H - pad - (y / 100) * (H - pad * 2);
  const deltas = props.map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid);
  return (
    <div data-testid="position-map-svg-fallback">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${props.map.title} positioning map (SVG fallback)`}>
        <rect width={W} height={H} fill="#ffffff" stroke="#cbd5e1" />
        <line x1={pad} y1={sy(0)} x2={W - pad} y2={sy(0)} stroke="#94a3b8" />
        <line x1={sx(0)} y1={pad} x2={sx(0)} y2={H - pad} stroke="#94a3b8" />
        {deltas.map((v) => (
          <line key={`${v.subjectRid}-${v.axisSetRid}`} x1={sx(v.accepted.x)} y1={sy(v.accepted.y)} x2={sx(v.proposed.x)} y2={sy(v.proposed.y)} stroke="#b45309" strokeWidth={1.5} strokeDasharray="4 3" />
        ))}
        {projection.points.map((pt) => (
          <g key={`${pt.subjectRid}-${pt.lifecycle}`}>
            <circle cx={sx(pt.x)} cy={sy(pt.y)} r={5} fill={pt.lifecycle === 'proposed' ? '#b45309' : '#1d4ed8'} data-rid={pt.rid} data-subject-id={pt.subjectId}>
              <title>{`${pt.label} (${pt.lifecycle})`}</title>
            </circle>
            <text x={sx(pt.x) + 7} y={sy(pt.y) - 6} fontSize={11}>{pt.label}</text>
          </g>
        ))}
        <text x={pad} y={H - 12} fontSize={11}>{`${projection.xAxis.lowLabel} -> ${projection.xAxis.highLabel}`}</text>
        <text x={pad} y={pad - 8} fontSize={11}>{`${projection.yAxis.lowLabel} -> ${projection.yAxis.highLabel}`}</text>
      </svg>
    </div>
  );
}

export function PositionMapViewerApp(props: PositionMapViewerProps) {
  const map = props.map ?? canonicalPositionMap;
  const initialRid = typeof window !== 'undefined' ? ridFromPath(window.location.pathname) : null;
  const [selectedMapRid, setSelectedMapRid] = useState<string>(initialRid ?? map.rid);
  const [axisSetRid, setAxisSetRid] = useState<string>(map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const [showAccepted, setShowAccepted] = useState(true);
  const [showProposed, setShowProposed] = useState(true);
  const [showDeltas, setShowDeltas] = useState(true);
  const [selected, setSelected] = useState<PositionMapAdapterPoint | null>(null);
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
      } catch { /* keep the bundled canonical map; the viewer stays useful offline */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = positionMapUrlForRid(selectedMapRid);
    if (window.location.pathname !== url) window.history.pushState(null, '', url);
  }, [selectedMapRid]);
  const projection = useMemo(() => positionMapProjection(map, axisSetRid), [map, axisSetRid]);
  const selectedSubject = selected ? map.subjects.find((s) => s.rid === selected.subjectRid) ?? null : null;
  const selectedCoordinates = selectedSubject ? (selectedSubject.positions[axisSetRid] ?? selectedSubject.positions[projection.axisSet.id]) : undefined;
  const useSvg = webGlFailed || (typeof window !== 'undefined' && !isWebGlAvailable());
  const decisions = [map.designDecision, ...(map.designDecisions ?? [])];
  return (
    <main data-testid="position-map-viewer">
      <header>
        <h1>{map.title}</h1>
        <p>Canonical positioning map <code>{map.rid}</code> (compat slug <code>{map.mapId}</code>). Read-only assessment data (Data \u2260 Authority).</p>
        <nav aria-label="Ontology views">
          <a href="/ontology/viewer">Ontology Viewer</a> \u00b7 <a href="/ontology/workbench">Workbench</a> \u00b7 <a href="/ontology/sql">SQL</a> \u00b7 <a href="/ontology">Ontology home</a>
        </nav>
      </header>
      <section aria-label="Map and axis controls">
        <label>Map (RID) <select aria-label="Positioning map" value={selectedMapRid} onChange={(e) => { setSelectedMapRid(e.target.value); setSelected(null); }}>
          {catalog.map((entry) => <option key={entry.rid} value={entry.rid}>{entry.label} \u2014 {entry.rid}</option>)}
        </select></label>
        <label>Axes <select aria-label="Axis set" value={axisSetRid} onChange={(e) => setAxisSetRid(e.target.value)}>
          {map.axisSets.map((axisSet) => <option key={axisSet.rid} value={axisSet.rid}>{axisSet.label}</option>)}
        </select></label>
        <label><input type="checkbox" checked={showAccepted} onChange={(e) => setShowAccepted(e.target.checked)} /> accepted</label>
        <label><input type="checkbox" checked={showProposed} onChange={(e) => setShowProposed(e.target.checked)} /> proposed</label>
        <label><input type="checkbox" checked={showDeltas} onChange={(e) => setShowDeltas(e.target.checked)} /> delta vectors</label>
        <p>X: {projection.xAxis.label} ({projection.xAxis.lowLabel} \u2192 {projection.xAxis.highLabel}) \u00b7 Y: {projection.yAxis.label} ({projection.yAxis.lowLabel} \u2192 {projection.yAxis.highLabel})</p>
        {Object.values(selectedCoordinates ?? {}).filter(Boolean).map((coordinate) => coordinate.kind === 'projected' && coordinate.projection ? <p key={coordinate.projection.method}>Projection ({coordinate.projection.method}): {coordinate.projection.lossDeclaration}</p> : null)}
      </section>
      <section aria-label="Positioning map canvas">
        {useSvg ? (
          <PositionMapSvgFallbackSvg map={map} axisSetRid={axisSetRid} />
        ) : (
          <PositionMapDeckCanvas map={map} axisSetRid={axisSetRid} showAccepted={showAccepted} showProposed={showProposed} showDeltas={showDeltas} onSelect={setSelected} onWebGlUnavailable={() => setWebGlFailed(true)} />
        )}
      </section>
      <section aria-label="Subject inspector">
        <h2>Subject inspector</h2>
        {selectedSubject ? (
          <div>
            <p><strong>{selectedSubject.label}</strong> ({selectedSubject.kind})</p>
            <p>RID: <code>{selectedSubject.rid}</code> \u00b7 compat slug: <code>{selectedSubject.id}</code></p>
            {selectedSubject.targetOntologyRid ? <p>Target ontology: <code>{selectedSubject.targetOntologyRid}</code></p> : null}
            {selectedSubject.summary ? <p>{selectedSubject.summary}</p> : null}
            {selected ? <p>Selected point: {selected.lifecycle} at x={selected.x}, y={selected.y} ({selected.coordinateKind}){selected.uncertainty !== undefined ? ` \u00b7 uncertainty ${selected.uncertainty}` : ''}</p> : null}
            <p>Evidence: {selectedSubject.evidenceRefs.join(', ')}</p>
            <p><a href={`/ontology/viewer?rid=${encodeURIComponent(selectedSubject.rid)}`}>Open in viewer</a> \u00b7 <a href={`/ontology/workbench?rid=${encodeURIComponent(selectedSubject.rid)}`}>Open in workbench</a> \u00b7 <a href={`/ontology/sql?rid=${encodeURIComponent(selectedSubject.rid)}`}>Open in SQL</a></p>
          </div>
        ) : <p>Select a point to inspect a subject.</p>}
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
                    return <td key={criterion.id}>{cell ? (cell.status === 'unknown' ? `unknown \u2014 ${cell.unknownReason ?? ''}` : cell.status) : 'unknown'}</td>;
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
      <footer><p>Identity separation: <code>rid</code> names resources; <code>basisRefs</code> name content bases ({map.basisRefs.join(', ')}). Bare slugs ({map.mapId}) stay valid compat aliases.</p></footer>
    </main>
  );
}
