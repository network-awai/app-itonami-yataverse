// Pure ATG view framing helpers (AWAI-4615 polish). No DOM, no WebGL.
// Used by the deck.gl canvas (OrbitView auto-fit) and unit-tested directly.
export type AtgVec3 = { x: number; y: number; z: number };

export const ATG_WORLD_RADIUS = 140;

// Bounding sphere of a point cloud: center + radius (deterministic).
export function boundingSphere(points: AtgVec3[]): { center: AtgVec3; radius: number } {
  if (points.length === 0) return { center: { x: 0, y: 0, z: 0 }, radius: 1 };
  let cx = 0; let cy = 0; let cz = 0;
  for (const p of points) { cx += p.x; cy += p.y; cz += p.z; }
  const n = points.length;
  cx /= n; cy /= n; cz /= n;
  let r = 0;
  for (const p of points) {
    const d = Math.hypot(p.x - cx, p.y - cy, p.z - cz);
    if (d > r) r = d;
  }
  return { center: { x: cx, y: cy, z: cz }, radius: Math.max(r, 1) };
}

/**
 * OrbitView zoom for a given container size and world radius.
 * deck.gl zoom convention: at zoom 0, 1 world unit is about 1 pixel, so
 * the projected diameter is 2*R*2^zoom pixels. We target a fill fraction
 * (default 0.68, inside the 60-75% band) of the smaller container edge.
 */
export function computeOrbitFitZoom(width: number, height: number, radius: number, fill = 0.68): number {
  const w = Number.isFinite(width) && width > 0 ? width : 1280;
  const h = Number.isFinite(height) && height > 0 ? height : 800;
  const r = Number.isFinite(radius) && radius > 0 ? radius : 1;
  const targetPx = Math.min(w, h) * fill;
  const zoom = Math.log2(targetPx / (2 * r));
  if (!Number.isFinite(zoom)) return 0;
  return Math.max(-6, Math.min(6, zoom));
}

/** Fraction of the smaller viewport edge filled at a given zoom (for tests). */
export function viewportFillFraction(width: number, height: number, radius: number, zoom: number): number {
  const edge = Math.min(width, height);
  if (!(edge > 0) || !(radius > 0)) return 0;
  return (2 * radius * Math.pow(2, zoom)) / edge;
}

/** Short human-readable display label (strip long prefixes, truncate at 22). */
/** AWAI-4640 declutter: hard cap label width so Msc2020/OpenAlex shards cannot touch. */
export function displayLabelTruncated(label: string, id?: string, maxChars = 16): string {
  const s = String(label ?? ''); const stripped = s.replace(/^(itonami\.math\.|connector:|type:|fact:|rdf:)/, ''); const head = stripped.length > maxChars ? stripped.slice(0, Math.max(0, maxChars - 1)) + '\u2026' : stripped;
  void id; return head || String(id ?? "site");
}
export function displayLabel(label: string, id?: string): string {
  let s = String(label ?? '');
  const strip = (prefix: string) => { if (s.startsWith(prefix)) s = s.slice(prefix.length); };
  strip('itonami.math.');
  strip('Msc2020LevelGroup:');
  strip('connector:');
  strip('type:');
  strip('fact:');
  strip('rdf:');
  if (s.length > 22) s = s.slice(0, 21) + '\u2026';
  void id;
  return s || String(id ?? 'site');
}

export type LabelBox = { x: number; y: number; w: number; h: number };

// Greedy non-overlap: keep a label box only if it intersects no kept box.
export function layoutLabelBoxes(items: { id: string; kind: string; degree: number; box: LabelBox }[]): Set<string> {
  const priority = (kind: string) => (kind === 'connector' ? 0 : kind === 'object-type' || kind === 'subject' ? 1 : 2);
  const sorted = [...items].sort((a, b) =>
    (priority(a.kind) - priority(b.kind)) || (b.degree - a.degree) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const kept: LabelBox[] = [];
  const keptIds = new Set<string>();
  const overlaps = (a: LabelBox, b: LabelBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  for (const item of sorted) {
    if (kept.some((k) => overlaps(k, item.box))) continue;
    kept.push(item.box);
    keptIds.add(item.id);
  }
  return keptIds;
}
