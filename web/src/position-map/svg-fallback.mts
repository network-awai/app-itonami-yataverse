// Pure SVG fallback for the positioning map (AWAI-4234 + AWAI-4700 Sumi & Washi).
// No DOM, no WebGL. Geometry from the ATG layout engine with centered framing.
import { buildAtgLayout } from '../../../ontology/atg-layout/atg-layout.mts';
import type { PositionMap } from '../../../ontology/position-map/position-map.mts';

export function renderPositionMapSvgFallbackForMap(map: PositionMap, axisSetRef?: string): string {
  const layout = buildAtgLayout({ positionMap: map, axisSetRef, mode: 'hilbert-3d' });
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 960; const H = 560; const pad = 64;
  const pts = layout.sites.map((s) => s.point);
  let minX = Math.min(...pts.map((p) => p.x)); let maxX = Math.max(...pts.map((p) => p.x));
  let minY = Math.min(...pts.map((p) => p.y)); let maxY = Math.max(...pts.map((p) => p.y));
  if (pts.length === 0) { minX = -1; maxX = 1; minY = -1; maxY = 1; }
  const spanX = Math.max(1e-9, maxX - minX); const spanY = Math.max(1e-9, maxY - minY);
  minX -= spanX * 0.12; maxX += spanX * 0.12; minY -= spanY * 0.12; maxY += spanY * 0.12;
  const sx = (x: number) => pad + ((x - minX) / Math.max(1e-9, maxX - minX)) * (W - pad * 2);
  const sy = (y: number) => H - pad - ((y - minY) / Math.max(1e-9, maxY - minY)) * (H - pad * 2 - 28);
  const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
  const hulls = layout.factors.filter((f) => f.hull2d.length >= 3).map((f) => {
    const d = f.hull2d.map((p, i) => (i === 0 ? 'M ' : 'L ') + sx(p.x).toFixed(1) + ' ' + sy(p.y).toFixed(1)).join(' ') + ' Z';
    return '<path d="' + d + '" fill="#b93815" fill-opacity="0.09" stroke="#6d28d9" stroke-opacity="0.55" data-factor-id="' + esc(f.id) + '"><title>tensor factor ' + esc(f.kind) + ' mean-width ' + f.meanWidth.toFixed(3) + ' (' + esc(f.formula) + ')</title></path>';
  }).join('');
  const wires = layout.edges.map((e) => {
    const a = byId.get(e.from); const b = byId.get(e.to);
    if (!a || !b) return '';
    const x1 = sx(a.point.x); const y1 = sy(a.point.y); const x2 = sx(b.point.x); const y2 = sy(b.point.y);
    const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2 - 14;
    return '<path d="M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Q ' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1) + '" fill="none" stroke="#b93815" stroke-width="2" stroke-opacity="0.9" data-edge-id="' + esc(e.id) + '" stroke-dasharray="5 3"><title>accepted to proposed delta</title></path>';
  }).join('');
  const rings = [0.3, 0.55, 0.8].map((f) => '<circle cx="' + (W / 2) + '" cy="' + (H / 2) + '" r="' + (Math.min(W, H) * f * 0.42).toFixed(1) + '" fill="none" stroke="#cfc9bb" stroke-opacity="0.85" stroke-dasharray="4 4"/>').join('');
  const points = layout.sites.map((s) => {
    const isProposed = s.lifecycle === 'proposed';
    const color = isProposed ? '#b93815' : '#1d4ed8';
    const cx = sx(s.point.x); const cy = sy(s.point.y);
    const canon = s.canonicalPoint ? ' canonical ' + s.canonicalPoint.x.toFixed(0) + ',' + s.canonicalPoint.y.toFixed(0) : '';
    return '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="11" fill="' + color + '" fill-opacity="0.14"/><circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="6" fill="' + color + '" stroke="#f7f5f0" stroke-width="1.3" data-rid="' + esc(s.rid ?? '') + '" data-subject-id="' + esc(s.id) + '"><title>' + esc(s.label) + ' (' + esc(s.lifecycle ?? '') + ')' + esc(canon) + '</title></circle><text x="' + (cx + 13).toFixed(1) + '" y="' + (cy - 8).toFixed(1) + '" font-family="ui-monospace, Menlo, monospace" font-size="11" fill="#161614">' + esc(s.label) + '</text>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(map.title) + ' ATG positioning map (SVG fallback)" data-atg-mode="' + esc(layout.mode) + '" data-rid="' + esc(map.rid) + '"><rect width="' + W + '" height="' + H + '" fill="#f2efe7" stroke="#d9d4c7"/>' + rings + hulls + wires + points + '<text x="' + pad + '" y="26" font-family="Georgia, serif" font-size="13.5" fill="#161614">ATG positioning map · ' + esc(layout.mode) + ' · sites ' + layout.stats.siteCount + ' · total mean-width ' + layout.stats.totalMeanWidth.toFixed(2) + '</text><text x="' + pad + '" y="' + (H - 14) + '" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#57534e">' + esc(layout.declaration) + '</text></svg>';
}
