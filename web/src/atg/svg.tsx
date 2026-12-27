// AWAI-4700: Washi & Sumi / Night Ink ATG SVG fallback (no innerHTML).
// Centered framing, greedy label suppression, jewel domain nodes, hulls, drop-pins, Bezier wires.
import type { ReactElement } from 'react';
import { jewelColorForSite, type YataverseTheme } from './theme.mjs';
import type { AtgLayout } from './types.mjs';
import { displayLabel, layoutLabelBoxes } from './view-fit.mjs';

export function AtgSvgFallback(props: { layout: AtgLayout; theme?: YataverseTheme; interactive?: boolean }): ReactElement {
  const { layout } = props;
  const theme: YataverseTheme = props.theme ?? 'paper';
  const isNight = theme === 'night';
  const bg = isNight ? '#0b0d12' : '#f2efe7';
  const border = isNight ? '#282e3d' : '#d9d4c7';
  const ring = isNight ? '#3f3f46' : '#cfc9bb';
  const axis = isNight ? '#52525b' : '#b0a99a';
  const ink = isNight ? '#f3f4f6' : '#161614';
  const muted = isNight ? '#9ca3af' : '#57534e';
  const accent = isNight ? '#f97316' : '#b93815';
  const strokeNode = isNight ? '#0b0d12' : '#f7f5f0';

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
    const stroke = e.kind.includes('join') || e.kind === 'delta' ? accent : muted;
    return (
      <path key={e.id} d={'M ' + x1 + ' ' + y1 + ' Q ' + mx + ' ' + my + ' ' + x2 + ' ' + y2}
        fill="none" stroke={stroke} strokeWidth={e.kind === 'delta' ? 2 : 1.25} strokeOpacity={0.8}
        data-edge-id={e.id} data-from={e.from} data-to={e.to}>
        <title>{e.label + ' · length ' + e.length.toFixed(2)}</title>
      </path>
    );
  });
  const hulls = layout.factors.filter((f) => f.hull2d.length >= 3).map((f) => {
    const d = f.hull2d.map((p, i) => (i === 0 ? 'M ' : 'L ') + sx(p.x).toFixed(1) + ' ' + sy(p.y).toFixed(1)).join(' ') + ' Z';
    return (
      <path key={f.id} d={d} fill={accent} fillOpacity={isNight ? 0.14 : 0.09} stroke={axis} strokeOpacity={0.65} strokeWidth={1.1} data-factor-id={f.id}>
        <title>{'tensor factor ' + f.kind + ' · mean-width ' + f.meanWidth.toFixed(3) + ' (' + f.formula + ')'}</title>
      </path>
    );
  });
  const legendKinds: readonly [string, string][] = [
    ['corporate', 'vermilion'],
    ['geospatial', 'cobalt'],
    ['medical', 'viridian'],
    ['mathematics', 'plum'],
  ];
  const legend = legendKinds.map(([domain, _role], i) => (
    <g key={domain} transform={'translate(' + (W - pad - 380 + i * 96) + ',' + (H - 22) + ')'}>
      <circle r={4.5} fill={jewelColorForSite({ id: domain }, theme).hex} />
      <text x={8} y={3.5} fontSize={10} fontFamily="ui-monospace, Menlo, monospace" fill={muted}>{domain}</text>
    </g>
  ));
  const sites = layout.sites.map((s) => {
    const cx = sx(s.point.x); const cy = sy(s.point.y);
    const floorY = Math.min(H - pad, Math.max(pad, sy(0)));
    const color = jewelColorForSite(s, theme).hex;
    const r = 4.5 + Math.min(6.5, s.degree);
    const showLabel = labelKept.has(s.id);
    const text = displayLabel(s.label, s.id);
    return (
      <g key={s.id} data-site-id={s.id} data-kind={s.kind} data-rid={s.rid ?? ''}>
        <line x1={cx} y1={cy} x2={cx} y2={floorY} stroke={muted} strokeOpacity={0.4} strokeWidth={1} strokeDasharray="3 3" />
        <circle cx={cx} cy={floorY} r={2.2} fill={color} fillOpacity={0.85} />
        <circle cx={cx} cy={cy} r={r + 5} fill={color} fillOpacity={isNight ? 0.2 : 0.12} />
        <circle cx={cx} cy={cy} r={r} fill={color} stroke={strokeNode} strokeWidth={1.3}>
          <title>{s.label + ' · ' + s.kind + ' · degree ' + s.degree + ' · h∞ ' + s.archimedeanHeight.toFixed(3)}</title>
        </circle>
        {showLabel ? <text x={cx + r + 4} y={cy - r} fontSize={10.5} fontFamily="ui-monospace, Menlo, monospace" fill={ink}>{text}</text> : null}
      </g>
    );
  });
  return (
    <div data-testid="atg-svg-fallback" style={{ width: '100%', height: '100%' }}>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox={'0 0 ' + W + ' ' + H} role="img"
        aria-label={'ATG tensor observatory for ' + (layout.basisCid ?? layout.rid ?? 'ontology') + ' (SVG fallback)'}
        data-atg-mode={layout.mode} data-basis-cid={layout.basisCid ?? ''} data-rid={layout.rid ?? ''}>
        <rect width={W} height={H} fill={bg} stroke={border} />
        {[0.3, 0.55, 0.8].map((f) => (
          <circle key={f} cx={W / 2} cy={H / 2} r={Math.min(W, H) * f * 0.42} fill="none" stroke={ring} strokeOpacity={0.85} strokeDasharray="4 4" />
        ))}
        <line x1={pad} y1={sy(0)} x2={W - pad} y2={sy(0)} stroke={axis} strokeOpacity={0.55} />
        {hulls}
        {wires}
        {sites}
        {legend}
        <text x={pad} y={26} fontSize={13} fontFamily="Georgia, serif" fill={ink}>{'Arithmetic Tensor Geometry observatory · ' + layout.mode}</text>
        <text x={pad} y={H - 12} fontSize={10.5} fontFamily="ui-monospace, Menlo, monospace" fill={muted}>
          {'sites ' + layout.stats.siteCount + ' · factors ' + layout.stats.factorCount + ' · total mean-width ' + layout.stats.totalMeanWidth.toFixed(2)}
        </text>
      </svg>
    </div>
  );
}
