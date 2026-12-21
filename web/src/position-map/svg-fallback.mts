// Pure SVG fallback for the positioning map (AWAI-4234 + AWAI-4615 dark ATG).
// No DOM, no WebGL: safe in Node tests, headless browsers, and the Worker.
// Geometry comes from the ATG layout engine (hilbert-3d over canonical xy).
import { buildAtgLayout } from '../../../ontology/atg-layout/atg-layout.mts';
import type { PositionMap } from '../../../ontology/position-map/position-map.mts';

export function renderPositionMapSvgFallbackForMap(map: PositionMap, axisSetRef?: string): string {
  const layout = buildAtgLayout({ positionMap: map, axisSetRef, mode: 'hilbert-3d' });
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 960; const H = 560; const pad = 64;
  const pts = layout.sites.map((s) => s.point);
  const minX = Math.min(0, ...pts.map((p) => p.x)); const maxX = Math.max(1, ...pts.map((p) => p.x));
  const minY = Math.min(0, ...pts.map((p) => p.y)); const maxY = Math.max(1, ...pts.map((p) => p.y));
  const sx = (x: number) => pad + ((x - minX) / Math.max(1e-9, maxX - minX)) * (W - pad * 2);
  const sy = (y: number) => H - pad - ((y - minY) / Math.max(1e-9, maxY - minY)) * (H - pad * 2);
  const byId = new Map(layout.sites.map((s) => [s.id, s] as const));
  const hulls = layout.factors.filter((f) => f.hull2d.length >= 3).map((f) => {
    const d = f.hull2d.map((p, i) => (i === 0 ? 'M ' : 'L ') + sx(p.x).toFixed(1) + ' ' + sy(p.y).toFixed(1)).join(' ') + ' Z';
    return '<path d="' + d + '" fill="#a78bfa" fill-opacity="0.12" stroke="#a78bfa" stroke-opacity="0.6" data-factor-id="' + esc(f.id) + '"><title>tensor factor ' + esc(f.kind) + ' mean-width ' + f.meanWidth.toFixed(3) + ' (' + esc(f.formula) + ')</title></path>';
  }).join('');
  const wires = layout.edges.map((e) => {
    const a = byId.get(e.from); const b = byId.get(e.to);
    if (!a || !b) return '';
    const x1 = sx(a.point.x); const y1 = sy(a.point.y); const x2 = sx(b.point.x); const y2 = sy(b.point.y);
    const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2 - 14;
    return '<path d="M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Q ' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1) + '" fill="none" stroke="#fbbf24" stroke-width="2" stroke-opacity="0.85" data-edge-id="' + esc(e.id) + '" stroke-dasharray="5 3"><title>accepted to proposed delta</title></path>';
  }).join('');
  const points = layout.sites.map((s) => {
    const isProposed = s.lifecycle === 'proposed';
    const color = isProposed ? '#fbbf24' : '#38bdf8';
    const cx = sx(s.point.x); const cy = sy(s.point.y);
    return '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="10" fill="' + color + '" fill-opacity="0.16"/><circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="5" fill="' + color + '" stroke="#e0f2fe" data-rid="' + esc(s.rid ?? '') + '" data-subject-id="' + esc(s.id) + '"><title>' + esc(s.label) + ' (' + esc(s.lifecycle ?? '') + ')</title></circle><text x="' + (cx + 12).toFixed(1) + '" y="' + (cy - 8).toFixed(1) + '" font-size="11" fill="#e2e8f0">' + esc(s.label) + '</text><text x="' + cx.toFixed(1) + '" y="' + (cy - 16).toFixed(1) + '" font-size="9" fill="#94a3b8" text-anchor="middle" font-family="ui-monospace, monospace">(' + s.point.x.toFixed(1) + ', ' + s.point.y.toFixed(1) + ', ' + s.point.z.toFixed(1) + ')</text>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(map.title) + ' ATG positioning map (SVG fallback)" data-atg-mode="' + esc(layout.mode) + '" data-rid="' + esc(map.rid) + '"><defs><radialGradient id="atg-pm-bg" cx="50%" cy="38%" r="80%"><stop offset="0%" stop-color="#0b1430"/><stop offset="100%" stop-color="#040712"/></radialGradient></defs><rect width="' + W + '" height="' + H + '" fill="url(#atg-pm-bg)" stroke="#1e293b"/>' + hulls + wires + points + '<text x="' + pad + '" y="26" font-size="13" fill="#e0f2fe" font-weight="600">ATG positioning map \u00b7 ' + esc(layout.mode) + ' \u00b7 sites ' + layout.stats.siteCount + ' \u00b7 total mean-width ' + layout.stats.totalMeanWidth.toFixed(2) + '</text><text x="' + pad + '" y="' + (H - 14) + '" font-size="11" fill="#94a3b8">' + esc(layout.declaration) + '</text></svg>';
}
