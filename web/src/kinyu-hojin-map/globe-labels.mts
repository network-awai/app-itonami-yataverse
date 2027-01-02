// AWAI-5212: Pure spherical front-hemisphere culling and non-overlapping label placement
// for the deck.gl _GlobeView 3D Globe on /ontology/kinyu-hojin-map.
// Zero DOM globals, zero node:* imports.

export interface GlobeLabelCandidate {
  readonly id: string;
  readonly text: string;
  readonly lon: number;
  readonly lat: number;
  readonly priority: number;
  readonly colorKind: 'sanctioned' | 'venue' | 'central-bank' | 'exchange' | 'rail' | 'default';
}

export interface GlobeViewCamera {
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
}

export interface PlacedGlobeLabel extends GlobeLabelCandidate {
  readonly screenX: number;
  readonly screenY: number;
  readonly position: readonly [number, number, number];
}

const DEG2RAD = Math.PI / 180;

function toUnitVec(lonDeg: number, latDeg: number): readonly [number, number, number] {
  const lon = lonDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  return [cosLat * Math.sin(lon), Math.sin(lat), cosLat * Math.cos(lon)];
}

/**
 * Selects a crisp, non-overlapping subset of front-hemisphere labels for a 3D globe view.
 * Back-facing points (dot <= minFrontDot) are culled so labels never bleed through the sphere.
 */
export function selectFrontHemisphereGlobeLabels(
  candidates: readonly GlobeLabelCandidate[],
  viewState: GlobeViewCamera,
  width: number,
  height: number,
): PlacedGlobeLabel[] {
  const safeW = Math.max(320, Number.isFinite(width) ? width : 1120);
  const safeH = Math.max(240, Number.isFinite(height) ? height : 600);
  const safeZoom = Math.max(0, Math.min(12, Number.isFinite(viewState.zoom) ? viewState.zoom : 1.35));

  const cam = toUnitVec(viewState.longitude, viewState.latitude);
  const lon0 = viewState.longitude * DEG2RAD;
  const lat0 = viewState.latitude * DEG2RAD;
  // Local tangent basis at camera sub-point: east (right) and north (up).
  const east: readonly [number, number, number] = [Math.cos(lon0), 0, -Math.sin(lon0)];
  const north: readonly [number, number, number] = [
    -Math.sin(lat0) * Math.sin(lon0),
    Math.cos(lat0),
    -Math.sin(lat0) * Math.cos(lon0),
  ];

  // Calibrated to deck.gl 9.4.2 _GlobeView sphere radius in CSS pixels (~255px at z=1.25 on desktop).
  const radiusPx = 108 * Math.pow(2, safeZoom);
  const minFrontDot = safeZoom < 1.8 ? 0.28 : 0.14;
  const maxLabels = safeZoom >= 3.2 ? 28 : safeZoom >= 2.1 ? 18 : 12;
  const padX = safeZoom < 1.8 ? 22 : 14;
  const padY = safeZoom < 1.8 ? 14 : 9;
  const charW = 7.4;
  const boxH = 20;
  const cx = safeW / 2;
  const cy = safeH / 2;
  const edgeMargin = 42;

  const sorted = [...candidates].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number; ax: number; ay: number }> = [];
  const placed: PlacedGlobeLabel[] = [];
  const minAnchorDist = safeZoom < 1.8 ? 78 : safeZoom < 2.5 ? 48 : 24;

  for (const cand of sorted) {
    if (!Number.isFinite(cand.lat) || !Number.isFinite(cand.lon)) continue;
    const isCritical = cand.colorKind === 'sanctioned' || cand.priority === 0;
    if (placed.length >= maxLabels && !isCritical) continue;

    const p = toUnitVec(cand.lon, cand.lat);
    const dot = p[0] * cam[0] + p[1] * cam[1] + p[2] * cam[2];
    if (dot <= (isCritical ? 0.04 : minFrontDot)) continue;

    const u = p[0] * east[0] + p[1] * east[1] + p[2] * east[2];
    const v = p[0] * north[0] + p[1] * north[1] + p[2] * north[2];
    const sx = cx + u * radiusPx;
    const sy = cy - v * radiusPx;

    if (
      sx < edgeMargin
      || sx > safeW - edgeMargin
      || sy < edgeMargin
      || sy > safeH - edgeMargin
    ) {
      continue;
    }

    if (!isCritical && boxes.some((b) => Math.hypot(sx - b.ax, sy - b.ay) < minAnchorDist)) {
      continue;
    }

    const labelText = cand.text.length > 20 ? cand.text.slice(0, 19) + '…' : cand.text;
    const w = Math.max(46, labelText.length * charW + 16);
    // Match exact TextLayer anchor: text centered horizontally at (sx, sy - offsetPx), baseline bottom.
    const offsetY = isCritical ? 20 : 14;
    const x0 = sx - w / 2;
    const x1 = sx + w / 2;
    const y0 = sy - offsetY - boxH;
    const y1 = sy - offsetY;

    if (!isCritical && (x0 < 12 || x1 > safeW - 12 || y0 < 12 || y1 > safeH - 12)) {
      continue;
    }
    const hits = boxes.some(
      (b) => x0 - padX < b.x1 && x1 + padX > b.x0 && y0 - padY < b.y1 && y1 + padY > b.y0,
    );
    if (!hits || isCritical) {
      boxes.push({ x0, y0, x1, y1, ax: sx, ay: sy });
      placed.push({
        ...cand,
        text: labelText,
        screenX: sx,
        screenY: sy,
        position: [cand.lon, cand.lat, isCritical ? 95_000 : 48_000],
      });
    }
  }

  return placed;
}
