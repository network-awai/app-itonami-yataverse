// AWAI-4715: Pure projection, collision culling, filtering, client SQL, and SVG renderer
// for /ontology/kinyu-hojin-map (zero DOM dependencies, reusable by React & Worker).
import {
  EPISTEMIC_META,
  MAP_LAYER_IDS,
  MAP_LAYER_META,
  WORLD_GEOMETRY,
  type AuditDisposition,
  type EpistemicStatus,
  type KinyuHojinMapArc,
  type KinyuHojinMapDataset,
  type KinyuHojinMapPoint,
  type MapLayerId,
  type MapPointLayerId,
  type MapRegion,
  type UnmappedEntityRecord,
} from './map-data.mts';

export const MAP_WIDTH = 1120;
export const MAP_HEIGHT = 580;

const PAD_X = 20;
const PAD_Y = 16;
const NE_MAX_X = 2.7354;
const NE_MAX_Y = 1.5522;
const INNER_W = MAP_WIDTH - PAD_X * 2;
const INNER_H = MAP_HEIGHT - PAD_Y * 2;
const SCALE_X = INNER_W / (2 * NE_MAX_X);
const SCALE_Y = INNER_H / (2 * NE_MAX_Y);
const CENTER_X = MAP_WIDTH / 2;
const CENTER_Y = MAP_HEIGHT / 2;

export function projectNaturalEarth(lon: number, lat: number): { x: number; y: number } {
  const clampedLon = Math.max(-180, Math.min(180, lon));
  const clampedLat = Math.max(-90, Math.min(90, lat));
  const phi = (clampedLat * Math.PI) / 180;
  const lam = (clampedLon * Math.PI) / 180;
  const phi2 = phi * phi;
  const phi4 = phi2 * phi2;
  const nx = lam * (0.8707 - 0.131979 * phi2 - 0.013791 * phi4 + 0.003971 * phi4 * phi2 - 0.001529 * phi4 * phi4);
  const ny = phi * (1.007226 + 0.015085 * phi2 - 0.044475 * phi4 + 0.028874 * phi4 * phi2 - 0.005916 * phi4 * phi4);
  return {
    x: CENTER_X + nx * SCALE_X,
    y: CENTER_Y - ny * SCALE_Y,
  };
}

export function buildGraticulePaths(): {
  parallels: string[];
  meridians: string[];
  framePath: string;
} {
  const parallels: string[] = [];
  for (const lat of [-60, -30, 0, 30, 60]) {
    const segs: string[] = [];
    for (let lon = -180; lon <= 180; lon += 6) {
      const p = projectNaturalEarth(lon, lat);
      segs.push(`${lon === -180 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    parallels.push(segs.join(''));
  }
  const meridians: string[] = [];
  for (const lon of [-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150]) {
    const segs: string[] = [];
    for (let lat = -85; lat <= 85; lat += 5) {
      const p = projectNaturalEarth(lon, lat);
      segs.push(`${lat === -85 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    meridians.push(segs.join(''));
  }
  const frame: string[] = [];
  for (let lon = -180; lon <= 180; lon += 6) {
    const p = projectNaturalEarth(lon, 90);
    frame.push(`${lon === -180 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  for (let lat = 90; lat >= -90; lat -= 5) {
    const p = projectNaturalEarth(180, lat);
    frame.push(`L${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  for (let lon = 180; lon >= -180; lon -= 6) {
    const p = projectNaturalEarth(lon, -90);
    frame.push(`L${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  for (let lat = -90; lat <= 90; lat += 5) {
    const p = projectNaturalEarth(-180, lat);
    frame.push(`L${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  frame.push('Z');
  return { parallels, meridians, framePath: frame.join('') };
}

export function buildArcSvgPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  curveOffset = 0,
): { d: string; midX: number; midY: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 6) {
    const loop = Math.max(18, 22 + Math.abs(curveOffset) * 0.45);
    const dir = curveOffset < 0 ? -1 : 1;
    const c1x = from.x - loop * 0.9 * dir;
    const c1y = from.y - loop * 1.15;
    const c2x = to.x + loop * 0.9 * dir;
    const c2y = to.y - loop * 1.15;
    return {
      d: `M${from.x.toFixed(1)},${from.y.toFixed(1)} C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}`,
      midX: (from.x + to.x) / 2,
      midY: from.y - loop * 0.86,
    };
  }
  const nx = -dy / dist;
  const ny = dx / dist;
  const arch = Math.min(92, Math.max(14, dist * 0.22)) + curveOffset;
  const cx = (from.x + to.x) / 2 + nx * arch * (ny <= 0 ? 1 : -1);
  const cy = (from.y + to.y) / 2 - Math.abs(arch * 0.65) + ny * arch * 0.2;
  const midX = 0.25 * from.x + 0.5 * cx + 0.25 * to.x;
  const midY = 0.25 * from.y + 0.5 * cy + 0.25 * to.y;
  return {
    d: `M${from.x.toFixed(1)},${from.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}`,
    midX,
    midY,
  };
}

export interface DisplayPosition {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly baseX: number;
  readonly baseY: number;
  readonly stackIndex: number;
  readonly stackSize: number;
}

/**
 * Computes deterministic screen-space golden-angle offsets ONLY for co-located points
 * sharing identical (lat, lon). Never mutates underlying verified coordinates.
 */
export function computeDisplayPositions(
  points: readonly KinyuHojinMapPoint[],
  zoom = 1,
): Map<string, DisplayPosition> {
  const safeZoom = Math.max(0.5, Number.isFinite(zoom) ? zoom : 1);
  const groups = new Map<string, KinyuHojinMapPoint[]>();
  for (const pt of points) {
    const key = `${pt.lat.toFixed(3)},${pt.lon.toFixed(3)}`;
    const list = groups.get(key) ?? [];
    list.push(pt);
    groups.set(key, list);
  }
  const out = new Map<string, DisplayPosition>();
  const goldenAngle = 2.399963229728653;
  for (const group of groups.values()) {
    group.sort((a, b) => {
      if (a.sanctionedBlocked !== b.sanctionedBlocked) return a.sanctionedBlocked ? -1 : 1;
      const layerDiff = MAP_LAYER_IDS.indexOf(a.layer) - MAP_LAYER_IDS.indexOf(b.layer);
      if (layerDiff !== 0) return layerDiff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const base = projectNaturalEarth(group[0]!.lon, group[0]!.lat);
    if (group.length === 1) {
      out.set(group[0]!.id, {
        id: group[0]!.id,
        x: base.x,
        y: base.y,
        baseX: base.x,
        baseY: base.y,
        stackIndex: 0,
        stackSize: 1,
      });
      continue;
    }
    const radiusScale = group.length > 6
      ? Math.max(1.8, 3.6 / Math.sqrt(safeZoom))
      : Math.max(3.1, 6.2 / Math.sqrt(safeZoom));
    group.forEach((pt, idx) => {
      if (idx === 0 && pt.sanctionedBlocked) {
        out.set(pt.id, {
          id: pt.id,
          x: base.x,
          y: base.y,
          baseX: base.x,
          baseY: base.y,
          stackIndex: idx,
          stackSize: group.length,
        });
        return;
      }
      const r = radiusScale * Math.sqrt(idx + 0.6);
      const theta = idx * goldenAngle;
      out.set(pt.id, {
        id: pt.id,
        x: base.x + Math.cos(theta) * r,
        y: base.y + Math.sin(theta) * r,
        baseX: base.x,
        baseY: base.y,
        stackIndex: idx,
        stackSize: group.length,
      });
    });
  }
  return out;
}

export interface LabelCandidate {
  readonly id: string;
  readonly text: string;
  readonly shortText?: string;
  readonly x: number;
  readonly y: number;
  readonly layer: MapPointLayerId;
  readonly sanctionedBlocked: boolean;
  readonly selected: boolean;
  readonly priority?: number;
}

export interface PlacedLabel {
  readonly id: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly boxX: number;
  readonly boxY: number;
  readonly boxW: number;
  readonly boxH: number;
}

const FLAGSHIP_EXCHANGE_PRIORITY_2 = new Set([
  'mic:XNYS',
  'mic:XLON',
  'mic:XJPX',
  'mic:XASX',
  'mic:BVMF',
  'mic:XNSE',
  'mic:XSES',
  'mic:XHKG',
]);

export function labelPriorityForPoint(pt: KinyuHojinMapPoint): number {
  if (pt.sanctionedBlocked) return 1;
  if (pt.layer === 'mic-exchanges') {
    if (pt.subkind === 'mic-venue-cluster') return 7;
    if (FLAGSHIP_EXCHANGE_PRIORITY_2.has(pt.id)) return 2;
    if (pt.subkind === 'exchange-venue' || pt.subkind === 'exchange-audit-rejected') return 3;
    return 6;
  }
  if (pt.layer === 'central-banks') {
    if (pt.subkind === 'central-bank-wikidata') return 7;
    return 3;
  }
  if (pt.layer === 'listed-nonprofits') {
    if (pt.subkind === 'listed-issuer' || pt.subkind === 'nonprofit-entity') return 7;
    return 4;
  }
  if (pt.layer === 'payment-rails') return 6;
  return 8;
}

function labelPriority(item: LabelCandidate): number {
  if (item.selected) return 0;
  if (item.sanctionedBlocked) return 1;
  if (typeof item.priority === 'number' && Number.isFinite(item.priority)) {
    return item.priority;
  }
  switch (item.layer) {
    case 'mic-exchanges': return 2;
    case 'central-banks': return 3;
    case 'listed-nonprofits': return 4;
    case 'sovereign-macro': return 8;
    case 'payment-rails': return 6;
  }
}

export function selectNonOverlappingLabels(
  items: readonly LabelCandidate[],
  zoom = 1,
): PlacedLabel[] {
  const safeZoom = Math.max(0.5, Number.isFinite(zoom) ? zoom : 1);
  const scale = 1 / Math.sqrt(Math.max(0.85, safeZoom));
  const maxLabels = safeZoom >= 3.2 ? 68 : safeZoom >= 1.8 ? 38 : 16;
  const charW = 6.3 * scale;
  const boxH = 15.5 * scale;
  const padX = 6.5 * scale;
  const offsetX = 8.5 * scale;
  const marginX = (safeZoom < 1.6 ? 10 : 5) * scale;
  const marginY = (safeZoom < 1.6 ? 7 : 3.5) * scale;
  const minAnchorDist = safeZoom < 1.6 ? 44 * scale : safeZoom < 2.4 ? 22 * scale : 0;

  const sorted = [...items].sort((a, b) => {
    const pDiff = labelPriority(a) - labelPriority(b);
    if (pDiff !== 0) return pDiff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const placed: Array<PlacedLabel & { readonly ax: number; readonly ay: number }> = [];
  for (const item of sorted) {
    const prio = labelPriority(item);
    if (safeZoom < 1.6 && prio >= 6 && !item.selected && !item.sanctionedBlocked) continue;
    if (placed.length >= maxLabels && !item.selected && !item.sanctionedBlocked) continue;

    if (!item.selected && !item.sanctionedBlocked && minAnchorDist > 0) {
      const tooClose = placed.some((p) => Math.hypot(item.x - p.ax, item.y - p.ay) < minAnchorDist);
      if (tooClose) continue;
    }

    const baseText = safeZoom < 1.6 ? (item.shortText ?? item.text) : item.text;
    const cap = safeZoom < 1.6 ? 14 : 22;
    const text = baseText.length > cap ? baseText.slice(0, cap - 1) + '…' : baseText;
    const w = Math.max(24 * scale, text.length * charW + padX * 2);

    const anchors: Array<{ boxX: number; boxY: number }> = [
      { boxX: item.x + offsetX, boxY: item.y - boxH / 2 },
      { boxX: item.x - offsetX - w, boxY: item.y - boxH / 2 },
      { boxX: item.x + offsetX * 0.6, boxY: item.y - boxH - 4 * scale },
      { boxX: item.x + offsetX * 0.6, boxY: item.y + 4 * scale },
    ];

    let chosen: { boxX: number; boxY: number } | null = null;
    for (const cand of anchors) {
      if (
        cand.boxX < 8
        || cand.boxX + w > MAP_WIDTH - 8
        || cand.boxY < 10
        || cand.boxY + boxH > MAP_HEIGHT - 8
      ) {
        continue;
      }
      const hits = placed.some(
        (p) =>
          cand.boxX - marginX < p.boxX + p.boxW
          && cand.boxX + w + marginX > p.boxX
          && cand.boxY - marginY < p.boxY + p.boxH
          && cand.boxY + boxH + marginY > p.boxY,
      );
      if (!hits) {
        chosen = cand;
        break;
      }
    }

    if (!chosen && item.selected) {
      chosen = {
        boxX: Math.max(8, Math.min(MAP_WIDTH - 8 - w, item.x + offsetX)),
        boxY: Math.max(10, Math.min(MAP_HEIGHT - 8 - boxH, item.y - boxH / 2)),
      };
    }

    if (chosen) {
      placed.push({
        id: item.id,
        text,
        x: chosen.boxX + padX * 0.5,
        y: chosen.boxY + boxH - 4.0 * scale,
        boxX: chosen.boxX,
        boxY: chosen.boxY,
        boxW: w,
        boxH,
        ax: item.x,
        ay: item.y,
      });
    }
  }
  return placed.map(({ ax: _ax, ay: _ay, ...rest }) => rest);
}

export interface MapFilterState {
  readonly activeLayers: ReadonlySet<MapLayerId>;
  readonly epistemicFilter: EpistemicStatus | 'all';
  readonly requiresOwnerOnly: boolean;
  readonly dispositionFilter: AuditDisposition | 'all';
  readonly regionFilter: MapRegion | 'all';
  readonly searchText: string;
  readonly sqlMatchedPointIds: ReadonlySet<string> | null;
  readonly sqlMatchedArcIds: ReadonlySet<string> | null;
}

export function createDefaultFilterState(): MapFilterState {
  return {
    activeLayers: new Set<MapLayerId>(MAP_LAYER_IDS),
    epistemicFilter: 'all',
    requiresOwnerOnly: false,
    dispositionFilter: 'all',
    regionFilter: 'all',
    searchText: '',
    sqlMatchedPointIds: null,
    sqlMatchedArcIds: null,
  };
}

export interface FilteredMapResult {
  readonly points: KinyuHojinMapPoint[];
  readonly arcs: KinyuHojinMapArc[];
  readonly visibleUnmapped: UnmappedEntityRecord[];
  readonly deltas: {
    readonly pointsTotal: number;
    readonly pointsShown: number;
    readonly pointsDelta: number;
    readonly arcsTotal: number;
    readonly arcsShown: number;
    readonly arcsDelta: number;
  };
}

export function filterMapDataset(
  dataset: KinyuHojinMapDataset,
  state: MapFilterState,
): FilteredMapResult {
  const q = state.searchText.trim().toLowerCase();
  const points = dataset.points.filter((pt) => {
    if (!state.activeLayers.has(pt.layer)) return false;
    if (state.epistemicFilter !== 'all' && pt.epistemicStatus !== state.epistemicFilter) return false;
    if (state.requiresOwnerOnly && !pt.requiresOwner) return false;
    if (state.dispositionFilter !== 'all' && pt.disposition !== state.dispositionFilter) return false;
    if (state.regionFilter !== 'all' && pt.region !== state.regionFilter) return false;
    if (state.sqlMatchedPointIds !== null && !state.sqlMatchedPointIds.has(pt.id)) return false;
    if (q) {
      const hay = `${pt.id} ${pt.name} ${pt.nameJa ?? ''} ${pt.countryIso3} ${pt.subkind} ${pt.standards.join(' ')} ${pt.summary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const arcs = state.activeLayers.has('multihop-corridors')
    ? dataset.arcs.filter((arc) => {
        if (state.epistemicFilter !== 'all' && arc.epistemicStatus !== state.epistemicFilter) return false;
        if (state.requiresOwnerOnly && !arc.requiresOwner) return false;
        if (state.sqlMatchedArcIds !== null && !state.sqlMatchedArcIds.has(arc.id)) return false;
        if (q) {
          const hay = `${arc.id} ${arc.chainId} ${arc.label} ${arc.kind} ${arc.fromLabel} ${arc.toLabel} ${arc.nodeSequence.join(' ')} ${arc.summary}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
    : [];

  const visibleUnmapped = dataset.unmapped.filter((rec) => {
    if (!state.activeLayers.has(rec.layer)) return false;
    if (state.epistemicFilter !== 'all' && rec.epistemicStatus !== state.epistemicFilter) return false;
    if (state.requiresOwnerOnly && !rec.requiresOwner) return false;
    if (q) {
      const hay = `${rec.id} ${rec.name} ${rec.reason}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    points,
    arcs,
    visibleUnmapped,
    deltas: {
      pointsTotal: dataset.points.length,
      pointsShown: points.length,
      pointsDelta: points.length - dataset.points.length,
      arcsTotal: dataset.arcs.length,
      arcsShown: arcs.length,
      arcsDelta: arcs.length - dataset.arcs.length,
    },
  };
}

export interface ClientSqlPreset {
  readonly id: string;
  readonly label: string;
  readonly sql: string;
}

export const CLIENT_SQL_PRESETS: readonly ClientSqlPreset[] = [
  {
    id: 'all-points',
    label: 'All points (top 40)',
    sql: 'SELECT id, name, layer, country_iso3, epistemic_status, disposition, requires_owner FROM map_points ORDER BY layer ASC, name ASC LIMIT 40',
  },
  {
    id: 'mir-sanctioned',
    label: 'Mir sanctioned-blocked',
    sql: "SELECT id, name, layer, country_iso3, epistemic_status, sanctioned_blocked, requires_owner FROM map_points WHERE epistemic_status = 'sanctioned-blocked'",
  },
  {
    id: 'exchanges-audit',
    label: 'Exchange rejections & gates',
    sql: "SELECT id, name, country_iso3, epistemic_status, disposition, license_status, probe_status FROM map_points WHERE layer = 'mic-exchanges' ORDER BY disposition ASC, name ASC",
  },
  {
    id: 'unverified-rails',
    label: 'Unverified payment rails',
    sql: "SELECT id, name, country_iso3, probe_status, epistemic_status, requires_owner FROM map_points WHERE layer = 'payment-rails' AND epistemic_status = 'unverified' ORDER BY country_iso3 ASC",
  },
  {
    id: 'owner-gates',
    label: 'requires_owner = true',
    sql: 'SELECT id, name, layer, country_iso3, epistemic_status, disposition FROM map_points WHERE requires_owner = true ORDER BY layer ASC LIMIT 50',
  },
  {
    id: 'apac-jpn',
    label: 'APAC & Japan hubs',
    sql: "SELECT id, name, layer, country_iso3, coord_precision, epistemic_status FROM map_points WHERE region = 'apac' AND country_iso3 = 'JPN' ORDER BY layer ASC",
  },
  {
    id: 'hop-corridors',
    label: '4–5 hop corridors',
    sql: 'SELECT id, chain_id, label, hops, resolved, epistemic_status, blocked_reason FROM map_arcs ORDER BY hops DESC, resolved ASC LIMIT 50',
  },
] as const;

export type ClientSqlResult =
  | {
      readonly ok: true;
      readonly table: 'map_points' | 'map_arcs' | 'map_unmapped';
      readonly columns: string[];
      readonly rows: Record<string, unknown>[];
      readonly totalTableRows: number;
      readonly matchedRowCount: number;
      readonly deltaRows: number;
      readonly matchedPointIds: ReadonlySet<string> | null;
      readonly matchedArcIds: ReadonlySet<string> | null;
      readonly elapsedMs: number;
      readonly serverSqlCalls: 0;
    }
  | {
      readonly ok: false;
      readonly error: 'sql-empty' | 'sql-write-refused' | 'sql-parse-error';
      readonly detail: string;
      readonly serverSqlCalls: 0;
    };

const WRITE_SQL_RE = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|ATTACH|DETACH|PRAGMA|VACUUM|EXEC|EXECUTE|GRANT|REVOKE)\b/i;

function normalizeColName(col: string): string {
  return col.trim().toLowerCase().replace(/_/g, '');
}

function pointToRow(pt: KinyuHojinMapPoint): Record<string, unknown> {
  return {
    id: pt.id,
    name: pt.name,
    name_ja: pt.nameJa ?? null,
    layer: pt.layer,
    subkind: pt.subkind,
    country_iso3: pt.countryIso3,
    region: pt.region,
    lat: pt.lat,
    lon: pt.lon,
    coord_precision: pt.coordPrecision,
    epistemic_status: pt.epistemicStatus,
    license_status: pt.licenseStatus,
    disposition: pt.disposition,
    requires_owner: pt.requiresOwner,
    sanctioned_blocked: pt.sanctionedBlocked,
    pack_cid: pt.packCid,
    collected_rows: pt.collectedRows,
    official_denominator: pt.officialDenominator,
    coverage_ratio: pt.coverageRatio,
    probe_status: pt.probeStatus,
    source_url: pt.sourceUrl,
  };
}

function arcToRow(arc: KinyuHojinMapArc): Record<string, unknown> {
  return {
    id: arc.id,
    chain_id: arc.chainId,
    label: arc.label,
    kind: arc.kind,
    hops: arc.hops,
    from_point_id: arc.fromPointId,
    to_point_id: arc.toPointId,
    from_label: arc.fromLabel,
    to_label: arc.toLabel,
    resolved: arc.resolved,
    epistemic_status: arc.epistemicStatus,
    blocked_reason: arc.blockedReason,
    requires_owner: arc.requiresOwner,
    pack_cid: arc.packCid,
    source_url: arc.sourceUrl,
  };
}

function unmappedToRow(rec: UnmappedEntityRecord): Record<string, unknown> {
  return {
    id: rec.id,
    name: rec.name,
    layer: rec.layer,
    epistemic_status: rec.epistemicStatus,
    requires_owner: rec.requiresOwner,
    reason: rec.reason,
    entity_count: rec.entityCount,
    source_url: rec.sourceUrl,
  };
}

function lookupField(row: Record<string, unknown>, col: string): { found: boolean; key: string; value: unknown } {
  const target = normalizeColName(col);
  for (const k of Object.keys(row)) {
    if (normalizeColName(k) === target) return { found: true, key: k, value: row[k] };
  }
  return { found: false, key: col, value: undefined };
}

function parseSqlLiteral(raw: string): unknown {
  const t = raw.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  if (/^null$/i.test(t)) return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

function splitTopLevelKeyword(expr: string, keyword: 'AND' | 'OR'): string[] {
  const parts: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let start = 0;
  const kwLen = keyword.length;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i]!;
    if (ch === "'" && !inDouble) {
      if (expr[i + 1] === "'") { i += 1; continue; }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; continue; }
    if (inSingle || inDouble) continue;
    if (ch === '(') { parenDepth += 1; continue; }
    if (ch === ')' && parenDepth > 0) { parenDepth -= 1; continue; }
    if (parenDepth === 0 && i + kwLen <= expr.length) {
      const slice = expr.slice(i, i + kwLen).toUpperCase();
      const prev = i === 0 ? ' ' : expr[i - 1]!;
      const next = i + kwLen >= expr.length ? ' ' : expr[i + kwLen]!;
      if (slice === keyword && /\s/.test(prev) && /\s/.test(next)) {
        parts.push(expr.slice(start, i).trim());
        start = i + kwLen;
        i += kwLen - 1;
      }
    }
  }
  parts.push(expr.slice(start).trim());
  return parts.filter(Boolean);
}

function evalSimpleCondition(row: Record<string, unknown>, rawCond: string): boolean {
  let cond = rawCond.trim();
  while (cond.startsWith('(') && cond.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < cond.length - 1; i += 1) {
      if (cond[i] === '(') depth += 1;
      else if (cond[i] === ')') depth -= 1;
      if (depth === 0) { balanced = false; break; }
    }
    if (!balanced) break;
    cond = cond.slice(1, -1).trim();
  }
  const orParts = splitTopLevelKeyword(cond, 'OR');
  if (orParts.length > 1) return orParts.some((p) => evalSimpleCondition(row, p));
  const andParts = splitTopLevelKeyword(cond, 'AND');
  if (andParts.length > 1) return andParts.every((p) => evalSimpleCondition(row, p));

  const nullMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+IS\s+(NOT\s+)?NULL$/i.exec(cond);
  if (nullMatch) {
    const { value } = lookupField(row, nullMatch[1]!);
    const isNull = value === null || value === undefined;
    return nullMatch[2] ? !isNull : isNull;
  }

  const inMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+(NOT\s+)?IN\s*\(([^)]+)\)$/i.exec(cond);
  if (inMatch) {
    const { value } = lookupField(row, inMatch[1]!);
    const vals = inMatch[3]!.split(',').map((s) => parseSqlLiteral(s));
    const hit = vals.some((v) => String(v).toLowerCase() === String(value ?? '').toLowerCase());
    return inMatch[2] ? !hit : hit;
  }

  const likeMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+(NOT\s+)?LIKE\s+(.+)$/i.exec(cond);
  if (likeMatch) {
    const { value } = lookupField(row, likeMatch[1]!);
    const pattern = String(parseSqlLiteral(likeMatch[3]!));
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
    const hit = new RegExp(`^${escaped}$`, 'i').test(String(value ?? ''));
    return likeMatch[2] ? !hit : hit;
  }

  const cmpMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/.exec(cond);
  if (cmpMatch) {
    const { found, value } = lookupField(row, cmpMatch[1]!);
    if (!found) return false;
    const op = cmpMatch[2]!;
    const rhs = parseSqlLiteral(cmpMatch[3]!);
    if (op === '=') {
      if (typeof value === 'boolean' && typeof rhs === 'boolean') return value === rhs;
      if (typeof value === 'number' && typeof rhs === 'number') return value === rhs;
      return String(value ?? '').toLowerCase() === String(rhs ?? '').toLowerCase();
    }
    if (op === '!=' || op === '<>') {
      if (typeof value === 'boolean' && typeof rhs === 'boolean') return value !== rhs;
      if (typeof value === 'number' && typeof rhs === 'number') return value !== rhs;
      return String(value ?? '').toLowerCase() !== String(rhs ?? '').toLowerCase();
    }
    const ln = Number(value);
    const rn = Number(rhs);
    if (Number.isFinite(ln) && Number.isFinite(rn)) {
      if (op === '>=') return ln >= rn;
      if (op === '<=') return ln <= rn;
      if (op === '>') return ln > rn;
      if (op === '<') return ln < rn;
    }
    const ls = String(value ?? '');
    const rs = String(rhs ?? '');
    if (op === '>=') return ls >= rs;
    if (op === '<=') return ls <= rs;
    if (op === '>') return ls > rs;
    return ls < rs;
  }
  throw new Error(`Unsupported WHERE clause: ${cond}`);
}

/**
 * Deterministic read-only client SQL evaluator over the loaded map dataset.
 * Executes strictly in memory (0 server SQL calls) and refuses any mutating SQL.
 */
export function runClientMapSql(dataset: KinyuHojinMapDataset, rawSql: string): ClientSqlResult {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const sql = String(rawSql ?? '').trim().replace(/;+\s*$/, '');
  if (!sql) {
    return { ok: false, error: 'sql-empty', detail: 'Enter a read-only SELECT query.', serverSqlCalls: 0 };
  }
  if (WRITE_SQL_RE.test(sql) || !/^SELECT\s+/i.test(sql)) {
    return {
      ok: false,
      error: 'sql-write-refused',
      detail: 'Read-only SELECT queries only; mutating/DDL statements are refused.',
      serverSqlCalls: 0,
    };
  }
  if (sql.includes(';')) {
    return {
      ok: false,
      error: 'sql-parse-error',
      detail: 'Multiple statements are not permitted.',
      serverSqlCalls: 0,
    };
  }

  const m = /^SELECT\s+([\s\S]+?)\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+WHERE\s+([\s\S]+?))?(?:\s+ORDER\s+BY\s+([A-Za-z0-9_,\s]+?))?(?:\s+LIMIT\s+(\d+))?$/i.exec(sql);
  if (!m) {
    return {
      ok: false,
      error: 'sql-parse-error',
      detail: 'Expected: SELECT <cols|*> FROM <map_points|map_arcs|map_unmapped> [WHERE ...] [ORDER BY ...] [LIMIT n]',
      serverSqlCalls: 0,
    };
  }

  const selectSpec = m[1]!.trim();
  const tableRaw = m[2]!.toLowerCase();
  const whereExpr = m[3]?.trim() ?? '';
  const orderExpr = m[4]?.trim() ?? '';
  const limitRaw = m[5] ? Math.min(500, Math.max(0, Number(m[5]))) : 200;

  let table: 'map_points' | 'map_arcs' | 'map_unmapped';
  let sourceRows: Record<string, unknown>[];
  if (tableRaw === 'map_points') {
    table = 'map_points';
    sourceRows = dataset.points.map(pointToRow);
  } else if (tableRaw === 'map_arcs') {
    table = 'map_arcs';
    sourceRows = dataset.arcs.map(arcToRow);
  } else if (tableRaw === 'map_unmapped') {
    table = 'map_unmapped';
    sourceRows = dataset.unmapped.map(unmappedToRow);
  } else {
    return {
      ok: false,
      error: 'sql-parse-error',
      detail: `Unknown table "${m[2]}". Available tables: map_points, map_arcs, map_unmapped`,
      serverSqlCalls: 0,
    };
  }

  let matched: Record<string, unknown>[];
  try {
    matched = whereExpr ? sourceRows.filter((row) => evalSimpleCondition(row, whereExpr)) : [...sourceRows];
  } catch (e) {
    return {
      ok: false,
      error: 'sql-parse-error',
      detail: e instanceof Error ? e.message : String(e),
      serverSqlCalls: 0,
    };
  }

  if (orderExpr) {
    const clauses = orderExpr.split(',').map((c) => {
      const parts = c.trim().split(/\s+/);
      return { col: parts[0]!, desc: /^DESC$/i.test(parts[1] ?? '') };
    });
    matched.sort((a, b) => {
      for (const cl of clauses) {
        const av = lookupField(a, cl.col).value;
        const bv = lookupField(b, cl.col).value;
        if (av === bv) continue;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        let cmp: number;
        if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
        else if (typeof av === 'boolean' && typeof bv === 'boolean') cmp = (av ? 1 : 0) - (bv ? 1 : 0);
        else cmp = String(av).localeCompare(String(bv));
        if (cmp !== 0) return cl.desc ? -cmp : cmp;
      }
      return 0;
    });
  }

  const totalMatched = matched.length;
  const matchedIds = new Set<string>(matched.map((r) => String(r.id)));
  const sliced = matched.slice(0, limitRaw);

  let columns: string[];
  let rows: Record<string, unknown>[];
  if (selectSpec === '*') {
    columns = sourceRows[0] ? Object.keys(sourceRows[0]) : ['id'];
    rows = sliced;
  } else {
    columns = selectSpec.split(',').map((c) => c.trim().replace(/\s+AS\s+[A-Za-z_][A-Za-z0-9_]*$/i, '').trim());
    rows = sliced.map((row) => {
      const obj: Record<string, unknown> = {};
      for (const col of columns) {
        const found = lookupField(row, col);
        obj[col] = found.found ? found.value : null;
      }
      return obj;
    });
  }

  const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true,
    table,
    columns,
    rows,
    totalTableRows: sourceRows.length,
    matchedRowCount: totalMatched,
    deltaRows: totalMatched - sourceRows.length,
    matchedPointIds: table === 'map_points' ? matchedIds : null,
    matchedArcIds: table === 'map_arcs' ? matchedIds : null,
    elapsedMs: Math.max(0, Math.round((end - start) * 100) / 100),
    serverSqlCalls: 0,
  };
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function layerColor(layer: MapLayerId): string {
  return MAP_LAYER_META.find((m) => m.id === layer)?.color ?? '#161614';
}

export function macroBubbleRadius(pt: KinyuHojinMapPoint): number {
  const n = pt.collectedRows ?? pt.officialDenominator ?? 0;
  if (n <= 0) return 9;
  return Math.max(9, Math.min(26, 6 + Math.log10(n + 1) * 3.1));
}

export function octagonPath(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const a = ((i * 45 + 22.5) * Math.PI) / 180;
    pts.push(`${i === 0 ? 'M' : 'L'}${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join('') + 'Z';
}

/** Pure SVG renderer (no DOM) for Worker ?format=svg and static monograph HTML. */
export function renderKinyuHojinMapSvg(dataset: KinyuHojinMapDataset): string {
  const grat = buildGraticulePaths();
  const positions = computeDisplayPositions(dataset.points, 1);
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAP_WIDTH} ${MAP_HEIGHT + 44}" role="img" aria-label="Financial, Corporate, and Payment Rails World Ontology Map">`,
  );
  parts.push(
    '<defs><pattern id="mir-hatch" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="5" stroke="#b93815" stroke-width="1.4"/></pattern></defs>',
  );
  parts.push(`<rect width="${MAP_WIDTH}" height="${MAP_HEIGHT + 44}" fill="#f2efe7"/>`);
  parts.push(`<path d="${grat.framePath}" fill="#f7f5f0" stroke="#9d9687" stroke-width="1"/>`);
  for (const d of grat.parallels) {
    parts.push(`<path d="${d}" fill="none" stroke="#e2ddd1" stroke-width="0.6"/>`);
  }
  for (const d of grat.meridians) {
    parts.push(`<path d="${d}" fill="none" stroke="#e2ddd1" stroke-width="0.6"/>`);
  }
  for (const d of WORLD_GEOMETRY.landPaths) {
    parts.push(`<path d="${d}" fill="#e9e4d7" stroke="#9d9687" stroke-width="0.65"/>`);
  }
  for (const d of WORLD_GEOMETRY.borderPaths) {
    parts.push(`<path d="${d}" fill="none" stroke="#cbc5b7" stroke-width="0.45"/>`);
  }

  for (const pt of dataset.points) {
    if (pt.layer !== 'sovereign-macro') continue;
    const pos = positions.get(pt.id) ?? projectNaturalEarth(pt.lon, pt.lat);
    if (pt.subkind === 'country-macro') {
      const r = Math.max(2.6, Math.min(6.4, 2.2 + Math.log10((pt.collectedRows ?? 1) + 1) * 2.1));
      parts.push(
        `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(180,83,9,0.12)" stroke="#b45309" stroke-opacity="0.55" stroke-width="0.65"><title>${escapeXml(pt.name)}</title></circle>`,
      );
      continue;
    }
    const r = macroBubbleRadius(pt);
    parts.push(
      `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(180,83,9,0.14)" stroke="#b45309" stroke-width="1.1"><title>${escapeXml(pt.name)}</title></circle>`,
    );
  }

  dataset.arcs.forEach((arc, idx) => {
    const f = projectNaturalEarth(arc.fromLon, arc.fromLat);
    const t = projectNaturalEarth(arc.toLon, arc.toLat);
    const curve = buildArcSvgPath(f, t, ((idx % 5) - 2) * 8);
    const isBlocked = arc.epistemicStatus === 'sanctioned-blocked';
    const isUnverified = arc.epistemicStatus === 'unverified' || !arc.resolved;
    const stroke = isBlocked ? '#b93815' : isUnverified ? '#8c8578' : '#b93815';
    const dash = isBlocked ? '5 3' : isUnverified ? '3 3' : '';
    const op = isBlocked ? '0.95' : isUnverified ? '0.55' : '0.45';
    parts.push(
      `<path d="${curve.d}" fill="none" stroke="${stroke}" stroke-opacity="${op}" stroke-width="${isBlocked ? '1.8' : '1.05'}"${dash ? ` stroke-dasharray="${dash}"` : ''}><title>${escapeXml(arc.label)} (${escapeXml(arc.epistemicStatus)})</title></path>`,
    );
    if (isBlocked) {
      parts.push(
        `<g stroke="#b93815" stroke-width="1.8"><line x1="${(curve.midX - 5).toFixed(1)}" y1="${(curve.midY - 5).toFixed(1)}" x2="${(curve.midX + 5).toFixed(1)}" y2="${(curve.midY + 5).toFixed(1)}"/><line x1="${(curve.midX + 5).toFixed(1)}" y1="${(curve.midY - 5).toFixed(1)}" x2="${(curve.midX - 5).toFixed(1)}" y2="${(curve.midY + 5).toFixed(1)}"/></g>`,
      );
    }
  });

  const labelCandidates: LabelCandidate[] = [];
  for (const pt of dataset.points) {
    if (pt.layer === 'sovereign-macro') continue;
    const pos = positions.get(pt.id) ?? projectNaturalEarth(pt.lon, pt.lat);
    if (pt.sanctionedBlocked) {
      parts.push(
        `<path d="${octagonPath(pos.x, pos.y, 9)}" fill="url(#mir-hatch)" stroke="#b93815" stroke-width="1.8"><title>${escapeXml(pt.name)} — sanctioned-blocked</title></path>`,
      );
      parts.push(
        `<g stroke="#161614" stroke-width="1.5"><line x1="${(pos.x - 4).toFixed(1)}" y1="${(pos.y - 4).toFixed(1)}" x2="${(pos.x + 4).toFixed(1)}" y2="${(pos.y + 4).toFixed(1)}"/><line x1="${(pos.x + 4).toFixed(1)}" y1="${(pos.y - 4).toFixed(1)}" x2="${(pos.x - 4).toFixed(1)}" y2="${(pos.y + 4).toFixed(1)}"/></g>`,
      );
    } else if (pt.layer === 'mic-exchanges') {
      const isCluster = pt.subkind === 'mic-venue-cluster';
      const s = isCluster ? 2.8 : 4.8;
      const fill = pt.disposition === 'rejected' ? '#b93815' : '#6d28d9';
      parts.push(
        `<polygon points="${pos.x.toFixed(1)},${(pos.y - s).toFixed(1)} ${(pos.x + s).toFixed(1)},${pos.y.toFixed(1)} ${pos.x.toFixed(1)},${(pos.y + s).toFixed(1)} ${(pos.x - s).toFixed(1)},${pos.y.toFixed(1)}" fill="${fill}" fill-opacity="${isCluster ? '0.72' : '1'}" stroke="#f7f5f0" stroke-width="${isCluster ? '0.55' : '0.9'}"><title>${escapeXml(pt.name)}</title></polygon>`,
      );
    } else if (pt.layer === 'central-banks') {
      const isWd = pt.subkind === 'central-bank-wikidata';
      const half = isWd ? 2.3 : 3.6;
      parts.push(
        `<rect x="${(pos.x - half).toFixed(1)}" y="${(pos.y - half).toFixed(1)}" width="${(half * 2).toFixed(1)}" height="${(half * 2).toFixed(1)}" fill="#15803d" fill-opacity="${isWd ? '0.76' : '1'}" stroke="#f7f5f0" stroke-width="${isWd ? '0.5' : '0.9'}"><title>${escapeXml(pt.name)}</title></rect>`,
      );
    } else if (pt.layer === 'listed-nonprofits') {
      const isSampled = pt.subkind === 'listed-issuer' || pt.subkind === 'nonprofit-entity';
      parts.push(
        `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${isSampled ? '2.5' : '4.2'}" fill="#1d4ed8" fill-opacity="${isSampled ? '0.8' : '1'}" stroke="#f7f5f0" stroke-width="${isSampled ? '0.5' : '0.9'}"><title>${escapeXml(pt.name)}</title></circle>`,
      );
    } else {
      const fill = pt.epistemicStatus === 'unverified' ? '#8c8578' : '#0f766e';
      parts.push(
        `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="2.7" fill="${fill}" stroke="#f7f5f0" stroke-width="0.65"><title>${escapeXml(pt.name)}</title></circle>`,
      );
    }
    labelCandidates.push({
      id: pt.id,
      text: pt.name,
      shortText: pt.shortLabel,
      x: pos.x,
      y: pos.y,
      layer: pt.layer,
      sanctionedBlocked: pt.sanctionedBlocked,
      selected: false,
      priority: labelPriorityForPoint(pt),
    });
  }

  for (const lbl of selectNonOverlappingLabels(labelCandidates, 1)) {
    parts.push(
      `<text x="${lbl.x.toFixed(1)}" y="${lbl.y.toFixed(1)}" font-family="ui-monospace, Menlo, monospace" font-size="8.5" fill="#161614" stroke="#f7f5f0" stroke-width="2.4" paint-order="stroke">${escapeXml(lbl.text)}</text>`,
    );
  }

  const footerY = MAP_HEIGHT + 25;
  parts.push(`<rect x="0" y="${MAP_HEIGHT}" width="${MAP_WIDTH}" height="44" fill="#efece4" stroke="#d9d4c7" stroke-width="0.8"/>`);
  parts.push(
    `<text x="18" y="${footerY}" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#161614">AWAI-4715 · ${escapeXml(dataset.kpis.mappedPointsTotal)} mapped · ${escapeXml(dataset.kpis.unmappedRecordsTotal)} unmapped groups · ${escapeXml(dataset.kpis.arcsTotal)} corridors · ${escapeXml(EPISTEMIC_META['sanctioned-blocked'].labelEn)}: Mir · AWAI-3464 Natural Earth 50m (CC0, Yataverse /ipfs/) · Data != Authority</text>`,
  );
  parts.push('</svg>');
  return parts.join('');
}
