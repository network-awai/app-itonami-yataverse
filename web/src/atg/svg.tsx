// React-rendered dark ATG SVG fallback (no innerHTML). Centered framing,
// greedy label suppression, hulls, drop-pins and Bezier wires.
import type { ReactElement } from 'react';
import type { AtgLayout } from './types.mjs';
import { displayLabel, layoutLabelBoxes } from './view-fit.mjs';

const KIND_HEX: Record<string, string> = {
  connector: '#38bdf8', 'object-type': '#a78bfa', fact: '#34d399',
  join: '#fbbf24', subject: '#a78bfa', 'rdf-subject': '#fbbf24', other: '#94a3b8',
};
function kindHex(kind: string, lifecycle?: string): string {
  if (lifecycle === 'proposed') return '#fbbf24';
  if (lifecycle === 'accepted') return '#38bdf8';
  return KIND_HEX[kind] ?? '#94a3b8';
}

export function AtgSvgFallback(props: { layout: AtgLayout; interactive?: boolean }): ReactElement {
  const { layout } = props;
  const W = 960; const H = 560; const pad = Math.round(W * 0.12);
  const pts = layout.sites.map((s) => s.point);
  let minX = 0; let maxX = 1; let minY = 0; let maxY = 1;
  if (pts.length > 0) {
    minX = Math.min(...pts.map((p) => p.x)); maxX = Math.max(...pts.map((p) => p.x));
    minY = Math.min(...pts.map((p) => p.y)); maxY = Math.max(...pts.map((p) => p.y));
    const spanX = Math.max(1e-9, maxX - minX); const spanY = Math.max(1e-9, maxY - minY);
    const mx = spanX * 0.12; const my = spanY * 0.12;
    minX -= mx; maxX += mx; minY -= my; maxY += my;
  }
  const sx = (x: number) => pad + ((x - minX) / Math.max(1e-9, maxX - minX)) * (W - pad * 2);
  const sy = (y: number) => H - pad - ((y - minY) / Math.max(1e-9, maxY - minY)) * (H - pad * 2 - 28);
  const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
  const labelKept = layoutLabelBoxes(layout.sites.map((s) => {
    const cx = sx(s.point.x); const cy = sy(s.point.y);
    const text = displayLabel(s.label, s.id);
    return { id: s.id, kind: s.kind, degree: s.degree, box: { x: cx + 10, y: cy - 18, w: text.length * 6.4, h: 14 } };
  }));
  const wires = layout.edges.map((e) => {
    const a = byId.get(e.from); const b = byId.get(e.to);
    if (!a || !b) return null;
    const x1 = sx(a.point.x); const y1 = sy(a.point.y); const x2 = sx(b.point.x); const y2 = sy(b.point.y);
    const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2 - 14;
    const stroke = e.kind.includes('join') || e.kind === 'delta' ? '#fbbf24' : '#64748b';
    return (
      <path key={e.id} d={'M ' + x1 + ' ' + y1 + ' Q ' + mx + ' ' + my + ' ' + x2 + ' ' + y2}
        fill="none" stroke={stroke} strokeWidth={e.kind === 'delta' ? 2 : 1.2} strokeOpacity={0.8}
        data-edge-id={e.id} data-from={e.from} data-to={e.to}>
        <title>{e.label + ' \u00b7 length ' + e.length.toFixed(2)}</title>
      </path>
    );
  });
  const hulls = layout.factors.filter((f) => f.hull2d.length >= 3).map((f) => {
    const d = f.hull2d.map((p, i) => (i === 0 ? 'M ' : 'L ') + sx(p.x).toFixed(1) + ' ' + sy(p.y).toFixed(1)).join(' ') + ' Z';
    return (
      <path key={f.id} d={d} fill="#38bdf8" fillOpacity={0.12} stroke="#38bdf8" strokeOpacity={0.6} strokeWidth={1.2} data-factor-id={f.id}>
        <title>{'tensor factor ' + f.kind + ' \u00b7 mean-width ' + f.meanWidth.toFixed(3) + ' (' + f.formula + ')'}</title>
      </path>
    );
  });
  const legend = ['connector', 'object-type', 'fact', 'join'].map((kind, i) => (
    <g key={kind} transform={'translate(' + (W - pad - 360 + i * 95) + ',' + (H - 22) + ')'}>
      <circle r={5} fill={kindHex(kind)} />
      <text x={9} y={4} fontSize={10} fill="#cbd5e1">{kind}</text>
    </g>
  ));
  const sites = layout.sites.map((s) => {
    const cx = sx(s.point.x); const cy = sy(s.point.y);
    const floorY = Math.min(H - pad, Math.max(pad, sy(0)));
    const color = kindHex(s.kind, s.lifecycle);
    const r = 4 + Math.min(7, s.degree);
    const showLabel = labelKept.has(s.id);
    const text = displayLabel(s.label, s.id);
    return (
      <g key={s.id} data-site-id={s.id} data-kind={s.kind} data-rid={s.rid ?? ''}>
        <line x1={cx} y1={cy} x2={cx} y2={floorY} stroke={color} strokeOpacity={0.35} strokeWidth={1} strokeDasharray="3 3" />
        <circle cx={cx} cy={floorY} r={2.2} fill={color} fillOpacity={0.8} />
        <circle cx={cx} cy={cy} r={r + 6} fill={color} fillOpacity={0.18} />
        <circle cx={cx} cy={cy} r={r} fill={color} stroke="#e0f2fe" strokeWidth={1.2}>
          <title>{s.label + ' \u00b7 ' + s.kind + ' \u00b7 degree ' + s.degree + ' \u00b7 h\u221e ' + s.archimedeanHeight.toFixed(3)}</title>
        </circle>
        {showLabel ? <text x={cx + r + 4} y={cy - r} fontSize={11} fill="#e2e8f0">{text}</text> : null}
      </g>
    );
  });
  return (
    <div data-testid="atg-svg-fallback">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox={'0 0 ' + W + ' ' + H} role="img"
        aria-label={'ATG tensor observatory for ' + (layout.basisCid ?? layout.rid ?? 'ontology') + ' (SVG fallback)' }
        data-atg-mode={layout.mode} data-basis-cid={layout.basisCid ?? ''} data-rid={layout.rid ?? ''}>
        <defs>
          <radialGradient id="atg-bg" cx="50%" cy="38%" r="80%">
            <stop offset="0%" stopColor="#0b1430" />
            <stop offset="100%" stopColor="#040712" />
          </radialGradient>
        </defs>
        <rect width={W} height={H} fill="url(#atg-bg)" stroke="#1e293b" />
        {[0.3, 0.55, 0.8].map((f) => (
          <circle key={f} cx={W / 2} cy={H / 2} r={Math.min(W, H) * f * 0.42} fill="none" stroke="#38bdf8" strokeOpacity={0.14} strokeDasharray="4 4" />
        ))}
        <line x1={pad} y1={sy(0)} x2={W - pad} y2={sy(0)} stroke="#475569" strokeOpacity={0.5} />
        {hulls}
        {wires}
        {sites}
        {legend}
        <text x={pad} y={26} fontSize={13} fill="#e0f2fe" fontWeight={600}>{'Arithmetic Tensor Geometry observatory \u00b7 ' + layout.mode}</text>
        <text x={pad} y={H - 14} fontSize={11} fill="#94a3b8">
          {'sites ' + layout.stats.siteCount + ' \u00b7 factors ' + layout.stats.factorCount + ' \u00b7 total mean-width ' + layout.stats.totalMeanWidth.toFixed(2) + ' \u00b7 ' + layout.declaration}
        </text>
      </svg>
    </div>
  );
}

