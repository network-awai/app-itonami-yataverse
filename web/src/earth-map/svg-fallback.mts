// AWAI-4717: Pure server/browser SVG fallback renderer for /ontology/map?format=svg.
// Zero DOM, zero WebGL, zero external tile references.
import { getBasemapLayer } from '../../../ontology/geo-basemap/basemap-manifest.mts';
import { materializeGeoDatasets } from '../sql-worker/geo-datasets.mts';

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderEarthMapSvgString(opts: { theme?: 'paper' | 'night'; title?: string } = {}): string {
  const isNight = opts.theme === 'night';
  const W = 960;
  const H = 480;
  const padX = 24;
  const padY = 40;
  const plotW = W - padX * 2;
  const plotH = H - padY - 32;
  const sx = (lon: number) => padX + ((lon + 180) / 360) * plotW;
  const sy = (lat: number) => padY + ((90 - lat) / 180) * plotH;

  const countries = getBasemapLayer('ne_50m_admin_0_countries');
  const basemapCid = countries?.cid ?? '';
  const { geo_airports, geo_routes, geo_domain_anchors } = materializeGeoDatasets();
  const title = opts.title ?? 'Yataverse Earth Map (Self-Hosted /ipfs Natural Earth)';

  const bg = isNight ? '#0b0e16' : '#f7f5f0';
  const panel = isNight ? '#111622' : '#f2efe7';
  const rule = isNight ? '#263044' : '#dfd9cc';
  const border = isNight ? '#334155' : '#d9d4c7';
  const ink = isNight ? '#f3f4f6' : '#161614';
  const muted = isNight ? '#9ca3af' : '#57534e';
  const arcColor = isNight ? '#60a5fa' : '#1d4ed8';
  const hubColor = isNight ? '#f97316' : '#b93815';
  const anchorColor = isNight ? '#34d399' : '#15803d';

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeXml(title)}" data-basemap-cid="${escapeXml(basemapCid)}" data-external-hosts="0">`,
  );
  parts.push(`<rect width="${W}" height="${H}" fill="${bg}"/>`);
  parts.push(`<rect x="${padX}" y="${padY}" width="${plotW}" height="${plotH}" fill="${panel}" stroke="${border}"/>`);

  // 30° graticule
  for (let lon = -150; lon <= 150; lon += 30) {
    const x = sx(lon).toFixed(1);
    parts.push(`<line x1="${x}" y1="${padY}" x2="${x}" y2="${padY + plotH}" stroke="${rule}" stroke-width="0.8"/>`);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = sy(lat).toFixed(1);
    parts.push(`<line x1="${padX}" y1="${y}" x2="${padX + plotW}" y2="${y}" stroke="${rule}" stroke-width="0.8"/>`);
  }

  // Aviation corridors (skip antimeridian-wrapping single straight lines)
  const topRoutes = geo_routes.slice(0, 180);
  for (const r of topRoutes) {
    if (Math.abs(r.origin_lon - r.dest_lon) > 180) continue;
    const x1 = sx(r.origin_lon);
    const y1 = sy(r.origin_lat);
    const x2 = sx(r.dest_lon);
    const y2 = sy(r.dest_lat);
    const mx = (x1 + x2) / 2;
    const my = Math.min(y1, y2) - Math.min(28, Math.hypot(x2 - x1, y2 - y1) * 0.14);
    parts.push(
      `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${arcColor}" stroke-opacity="0.35" stroke-width="0.9"/>`,
    );
  }

  // Major airports
  for (const a of geo_airports.slice(0, 220)) {
    const cx = sx(a.lon).toFixed(1);
    const cy = sy(a.lat).toFixed(1);
    const isMajor = a.route_degree >= 12;
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="${isMajor ? '3.4' : '1.8'}" fill="${isMajor ? hubColor : arcColor}" fill-opacity="${isMajor ? '0.92' : '0.58'}" stroke="${bg}" stroke-width="0.6"><title>${escapeXml((a.iata ? a.iata + ' · ' : '') + a.name)}</title></circle>`,
    );
  }

  // Verified domain anchors
  for (const d of geo_domain_anchors) {
    const cx = sx(d.lon).toFixed(1);
    const cy = sy(d.lat).toFixed(1);
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="5.2" fill="none" stroke="${anchorColor}" stroke-width="1.3" stroke-opacity="0.75"/>`,
    );
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="2.6" fill="${anchorColor}"><title>${escapeXml(d.display_name + ' — ' + d.anchor_label)}</title></circle>`,
    );
  }

  // Key hub labels
  const labelCodes = new Set(['HND', 'SIN', 'LHR', 'JFK', 'SFO', 'SYD', 'DXB', 'GVA']);
  for (const a of geo_airports) {
    if (!a.iata || !labelCodes.has(a.iata)) continue;
    const x = (sx(a.lon) + 6).toFixed(1);
    const y = (sy(a.lat) - 4).toFixed(1);
    parts.push(`<text x="${x}" y="${y}" font-family="ui-monospace, Menlo, monospace" font-size="9.5" fill="${ink}">${escapeXml(a.iata)}</text>`);
  }

  parts.push(
    `<text x="${padX}" y="24" font-family="Georgia, serif" font-size="13.5" fill="${ink}">${escapeXml(title)}</text>`,
  );
  parts.push(
    `<text x="${W - padX}" y="24" text-anchor="end" font-family="ui-monospace, Menlo, monospace" font-size="10" fill="${muted}">${geo_airports.length} airports · ${geo_routes.length} corridors · ${geo_domain_anchors.length} anchors · 0 external hosts</text>`,
  );
  parts.push(
    `<text x="${padX}" y="${H - 10}" font-family="ui-monospace, Menlo, monospace" font-size="9.5" fill="${muted}">Basemap: /ipfs/${escapeXml(basemapCid)} (Natural Earth 1:50m, Public domain, two-pin SHA-256)</text>`,
  );
  parts.push('</svg>');
  return parts.join('');
}
