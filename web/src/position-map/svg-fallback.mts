// Pure SVG fallback for the positioning map (AWAI-4234). No DOM, no WebGL: safe in
// Node tests, headless browsers, and the Worker. Geometry mirrors the React viewer.
import { positionMapProjection, type PositionMap } from '../../../ontology/position-map/position-map.mts';

export function renderPositionMapSvgFallbackForMap(map: PositionMap, axisSetRef?: string): string {
  const projection = positionMapProjection(map, axisSetRef ?? map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 640; const H = 420; const pad = 48;
  const sx = (x: number) => pad + (x / 100) * (W - pad * 2);
  const sy = (y: number) => H - pad - (y / 100) * (H - pad * 2);
  const points = projection.points.map((pt) => `<circle cx="${sx(pt.x).toFixed(1)}" cy="${sy(pt.y).toFixed(1)}" r="5" fill="${pt.lifecycle === 'proposed' ? '#b45309' : '#1d4ed8'}" data-rid="${esc(pt.rid)}" data-subject-id="${esc(pt.subjectId)}"><title>${esc(pt.label)} (${esc(pt.lifecycle)})</title></circle><text x="${(sx(pt.x) + 7).toFixed(1)}" y="${(sy(pt.y) - 6).toFixed(1)}" font-size="11">${esc(pt.label)}</text>`).join('');
  const lines = map.deltaVectors.filter((v) => v.axisSetRid === projection.axisSet.rid).map((v) => `<line x1="${sx(v.accepted.x)}" y1="${sy(v.accepted.y)}" x2="${sx(v.proposed.x)}" y2="${sy(v.proposed.y)}" stroke="#b45309" stroke-width="1.5" stroke-dasharray="4 3"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(map.title)} positioning map (SVG fallback)"><rect width="${W}" height="${H}" fill="#ffffff" stroke="#cbd5e1"/><line x1="${pad}" y1="${sy(0)}" x2="${W - pad}" y2="${sy(0)}" stroke="#94a3b8"/><line x1="${sx(0)}" y1="${pad}" x2="${sx(0)}" y2="${H - pad}" stroke="#94a3b8"/>${lines}${points}<text x="${pad}" y="${H - 12}" font-size="11">${esc(projection.xAxis.lowLabel)} \u2192 ${esc(projection.xAxis.highLabel)}</text><text x="${pad}" y="${pad - 8}" font-size="11">${esc(projection.yAxis.lowLabel)} \u2192 ${esc(projection.yAxis.highLabel)}</text></svg>`;
}
