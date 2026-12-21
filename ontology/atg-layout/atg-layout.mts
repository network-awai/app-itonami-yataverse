// yataverse.ontology.atg-layout/v1 (AWAI-4615, item:1484).
//
// Pure deterministic ATG-inspired geometric layout for the Yataverse ontology
// graph and position maps. Zero WebGL, zero nondeterministic RNG, testable in node.
//
// Honesty (fail-closed labelling): this module computes a deterministic
// geometric projection inspired by arithmetic tensor geometry (Hilbert spectral
// embedding + convex-hull mean-width cost + valuation-height proxy). It does
// NOT prove a theorem, compute a Strassen exponent, or evaluate a real
// number-field valuation of ontology entities. Every output carries
// ATG_LAYOUT_DECLARATION making that explicit.
//
// Identity separation: basisCid (content) and rid (resource) are carried on
// separate fields and never mixed or substituted for one another.

import {
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
  positionMapProjection,
  type PositionMap,
  type PositionMapDesignDecision,
} from '../position-map/position-map.mts';

export const ATG_LAYOUT_SCHEMA = 'yataverse.ontology.atg-layout/v1' as const;
export const ATG_LAYOUT_VERSION = 1 as const;
export const ATG_LAYOUT_DECLARATION = 'ATG-inspired deterministic geometric layout (Hilbert spectral embedding + convex-hull mean-width cost + valuation-height proxy; not a theorem proof)' as const;
export const ATG_FIBONACCI_SAMPLE_COUNT = 162 as const;
export const ATG_MAX_SITES = 500 as const;
export const ATG_MAX_FACTORS = 512 as const;
export const ATG_LAYOUT_MODES = Object.freeze(['hilbert-3d', 'mean-width-relaxed', 'adelic-shells', 'layered-tensor'] as const);
export type AtgLayoutMode = (typeof ATG_LAYOUT_MODES)[number];

export const ATG_LAYOUT_PROJECTION_DECISION_ID = 'yataverse.viewer.atg-layout-projection' as const;
export const ATG_ROOT_SURFACE_DECISION_ID = 'yataverse.viewer.atg-root-surface' as const;
export const ATG_SCOPE = 'codex:AWAI-4615' as const;

export type AtgPoint = { x: number; y: number; z: number };
export type AtgSiteKind = 'connector' | 'object-type' | 'fact' | 'join' | 'rdf-subject' | 'subject' | 'other';

export type AtgSite = {
  id: string;
  label: string;
  kind: AtgSiteKind;
  layer: string;
  degree: number;
  height: number;
  archimedeanHeight: number;
  placeProxy: number;
  placeLabel: string;
  stratum: string;
  point: AtgPoint;
  // Canonical (raw) coordinates before view framing. For position maps these
  // are the verbatim [0,100] axis values; `point` is centered/scaled for display.
  canonicalPoint?: AtgPoint;
  rid?: string;
  lifecycle?: string;
  meta: Record<string, unknown>;
};

export type AtgEdge = {
  id: string;
  from: string;
  to: string;
  kind: string;
  label: string;
  length: number;
  meta: Record<string, unknown>;
};

export type MeanWidthFormula = 'singleton' | 'exact-euclidean-distance' | 'exact-triangle-half-perimeter' | 'fibonacci-sphere-support-3d';

export type AtgFactor = {
  id: string;
  kind: string;
  siteIds: string[];
  points: AtgPoint[];
  centroid: AtgPoint;
  hull2d: { x: number; y: number }[];
  meanWidth: number;
  xyHalfPerimeter: number;
  formula: MeanWidthFormula;
  sampleCount?: number;
  lossDeclaration: string;
};

export type AtgGraphInput = {
  schema?: string;
  basisCid?: string;
  id?: string;
  nodes?: unknown[];
  edges?: unknown[];
  layers?: unknown[];
};

export type AtgLayoutResult = {
  schema: typeof ATG_LAYOUT_SCHEMA;
  version: typeof ATG_LAYOUT_VERSION;
  declaration: typeof ATG_LAYOUT_DECLARATION;
  mode: AtgLayoutMode;
  method: string;
  lossDeclaration: string;
  basisCid: string | null;
  rid: string | null;
  axisSetRid?: string;
  framing?: { center: AtgPoint; radius: number; worldRadius: number; canonicalCenter: AtgPoint };
  stats: {
    siteCount: number;
    edgeCount: number;
    factorCount: number;
    totalMeanWidth: number;
    maxFactorMeanWidth: number;
    avgEdgeLength: number;
    heightRange: { min: number; max: number };
    basisCid: string | null;
    schema: typeof ATG_LAYOUT_SCHEMA;
  };
  sites: AtgSite[];
  edges: AtgEdge[];
  factors: AtgFactor[];
  relaxation?: { initialTotalMeanWidth: number; relaxedTotalMeanWidth: number; iterationCount: number; converged: boolean; delta: number };
  productFormulaBalance?: {
    globalLogHeightSum: number;
    localPlaceWeightSum: number;
    normalizedBalance: number;
    definition: string;
    lossDeclaration: string;
  };
  designDecisions: AtgDesignDecision[];
};

// Minimal structural mirror of PositionMapDesignDecision for the ATG decisions.
// Totals/ranking/gate/digest are always recomputed, never caller-supplied.
export type AtgDesignDecision = PositionMapDesignDecision;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function finiteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function round6(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function dist3(a: AtgPoint, b: AtgPoint): number {
  const dx = a.x - b.x; const dy = a.y - b.y; const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function centroidOf(points: AtgPoint[]): AtgPoint {
  if (points.length === 0) return { x: 0, y: 0, z: 0 };
  let x = 0; let y = 0; let z = 0;
  for (const p of points) { x += p.x; y += p.y; z += p.z; }
  const n = points.length;
  return { x: round6(x / n), y: round6(y / n), z: round6(z / n) };
}

// ---- Convex hull (Andrew monotone chain, exact 2D) ----
export function convexHull2d(points: { x: number; y: number }[]): { x: number; y: number }[] {
  const pts = [...points].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const uniq: { x: number; y: number }[] = [];
  for (const p of pts) {
    const last = uniq[uniq.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) uniq.push({ x: p.x, y: p.y });
  }
  if (uniq.length <= 1) return uniq;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: { x: number; y: number }[] = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return [...lower, ...upper];
}

function hullPerimeter(hull: { x: number; y: number }[]): number {
  if (hull.length < 2) return 0;
  let s = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!; const b = hull[(i + 1) % hull.length]!;
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

// Golden-spiral (Fibonacci sphere) directions, deterministic.
export function fibonacciDirections(count: number): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = count === 1 ? 0 : 1 - (i / Math.max(1, count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    out.push({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r });
  }
  return out;
}

/**
 * Exact/finite mean width of a site set S in R^3.
 * |S|=1: 0. |S|=2: Euclidean distance. |S|=3: half-perimeter.
 * |S|>=4: average support width over ATG_FIBONACCI_SAMPLE_COUNT directions.
 */
export function meanWidthOf(points: AtgPoint[]): { meanWidth: number; formula: MeanWidthFormula; xyHalfPerimeter: number; hull2d: { x: number; y: number }[]; sampleCount?: number; lossDeclaration: string } {
  const hull2d = convexHull2d(points.map((p) => ({ x: p.x, y: p.y })));
  const xyHalfPerimeter = round6(0.5 * hullPerimeter(hull2d));
  if (points.length <= 1) {
    return { meanWidth: 0, formula: 'singleton', xyHalfPerimeter: 0, hull2d, lossDeclaration: 'singleton site set has zero width by definition' };
  }
  if (points.length === 2) {
    return { meanWidth: round6(dist3(points[0]!, points[1]!)), formula: 'exact-euclidean-distance', xyHalfPerimeter, hull2d, lossDeclaration: 'exact Euclidean distance for a 2-site tensor factor' };
  }
  if (points.length === 3) {
    const per = dist3(points[0]!, points[1]!) + dist3(points[1]!, points[2]!) + dist3(points[2]!, points[0]!);
    return { meanWidth: round6(per / 2), formula: 'exact-triangle-half-perimeter', xyHalfPerimeter, hull2d, lossDeclaration: 'exact half-perimeter for a 3-site tensor factor' };
  }
  const dirs = fibonacciDirections(ATG_FIBONACCI_SAMPLE_COUNT);
  let total = 0;
  for (const d of dirs) {
    let mx = -Infinity; let mn = Infinity;
    for (const p of points) {
      const v = d.x * p.x + d.y * p.y + d.z * p.z;
      if (v > mx) mx = v;
      if (v < mn) mn = v;
    }
    total += (mx - mn);
  }
  return {
    meanWidth: round6(total / dirs.length),
    formula: 'fibonacci-sphere-support-3d',
    xyHalfPerimeter,
    hull2d,
    sampleCount: ATG_FIBONACCI_SAMPLE_COUNT,
    lossDeclaration: 'deterministic Fibonacci-sphere average support width (162 directions); approximates the continuum mean width with bounded sampling error',
  };
}

function hashSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = (h * 16777619) >>> 0;
  }
  return h >>> 0;
}

// Deterministic orthonormal-ish seed vectors (no nondeterministic RNG).
function seedVector(ids: string[], salt: number): number[] {
  return ids.map((id, i) => {
    const h = hashSeed(id + '#' + salt + '#' + i);
    const v = ((h % 20001) - 10000) / 10000;
    return v === 0 ? 0.5 : v;
  });
}

function normalize(v: number[]): number[] {
  const mean = v.reduce((s, x) => s + x, 0) / (v.length || 1);
  const centered = v.map((x) => x - mean);
  const norm = Math.sqrt(centered.reduce((s, x) => s + x * x, 0));
  if (!Number.isFinite(norm) || norm < 1e-12) return centered.map(() => 0);
  return centered.map((x) => x / norm);
}

function orthogonalize(v: number[], against: number[][]): number[] {
  let out = [...v];
  for (const u of against) {
    let dot = 0;
    for (let i = 0; i < out.length; i++) dot += out[i]! * u[i]!;
    out = out.map((x, i) => x - dot * u[i]!);
  }
  return normalize(out);
}

// Apply normalized Laplacian Lsym = I - D^-1/2 A D^-1/2 to a vector.
function applyLsym(v: number[], adj: Map<number, Map<number, number>>, deg: number[]): number[] {
  const n = v.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const di = deg[i] ?? 0;
    let sum = v[i]!;
    const nbrs = adj.get(i);
    if (nbrs && di > 0) {
      for (const [j, w] of nbrs) {
        const dj = deg[j] ?? 0;
        if (dj > 0) sum -= (w / Math.sqrt(di * dj)) * v[j]!;
      }
    }
    out[i] = sum;
  }
  return out;
}

// Shifted power / subspace iteration for the two smallest non-trivial
// eigenvectors of Lsym. Deterministic; falls back to a polar ring when the
// spectrum is degenerate (disconnected, empty, or single-node graphs).
function spectralEmbedding(ids: string[], edges: { a: number; b: number; w: number }[]): { xs: number[]; ys: number[]; method: string; lossDeclaration: string } {
  const n = ids.length;
  if (n === 0) return { xs: [], ys: [], method: 'empty-ring', lossDeclaration: 'empty graph: no sites to embed' };
  if (n === 1) return { xs: [0], ys: [0], method: 'singleton', lossDeclaration: 'single site placed at the origin' };
  const adj = new Map<number, Map<number, number>>();
  const deg = new Array<number>(n).fill(0);
  const addW = (i: number, j: number, w: number) => {
    const m = adj.get(i) ?? new Map<number, number>();
    m.set(j, (m.get(j) ?? 0) + w); adj.set(i, m);
    deg[i] = (deg[i] ?? 0) + w; deg[j] = (deg[j] ?? 0) + w;
  };
  // Build symmetric adjacency (store each undirected edge once).
  const seen = new Map<string, number>();
  for (const e of edges) {
    const key = e.a < e.b ? e.a + '|' + e.b : e.b + '|' + e.a;
    seen.set(key, (seen.get(key) ?? 0) + e.w);
  }
  for (const [key, w] of seen) {
    const [a, b] = key.split('|').map(Number);
    if (a === b) continue;
    const m = adj.get(a!) ?? new Map<number, number>();
    m.set(b!, (m.get(b!) ?? 0) + w); adj.set(a!, m);
    const m2 = adj.get(b!) ?? new Map<number, number>();
    m2.set(a!, (m2.get(a!) ?? 0) + w); adj.set(b!, m2);
    deg[a!] = (deg[a!] ?? 0) + w; deg[b!] = (deg[b!] ?? 0) + w;
  }
  // Shifted iteration: largest eigenvectors of (2I - Lsym) correspond to the
  // smallest of Lsym. Deflate the constant vector implicitly by centering.
  const shiftApply = (v: number[]) => {
    const lv = applyLsym(v, adj, deg);
    return lv.map((x, i) => 2 * v[i]! - x);
  };
  let u1 = normalize(seedVector(ids, 1));
  let u2 = normalize(seedVector(ids, 2));
  u2 = orthogonalize(u2, [u1]);
  let prevX: number[] | null = null;
  let converged = false;
  for (let iter = 0; iter < 200; iter++) {
    u1 = normalize(shiftApply(u1));
    u2 = orthogonalize(normalize(shiftApply(u2)), [u1]);
    if (prevX) {
      let d = 0;
      for (let i = 0; i < n; i++) d = Math.max(d, Math.abs(u1[i]! - prevX[i]!));
      if (d < 1e-9) { converged = true; break; }
    }
    prevX = [...u1];
  }
  const normU1 = Math.sqrt(u1.reduce((s, x) => s + x * x, 0));
  const normU2 = Math.sqrt(u2.reduce((s, x) => s + x * x, 0));
  const usable = Number.isFinite(normU1) && Number.isFinite(normU2) && normU1 > 1e-9 && normU2 > 1e-9
    && u1.some((x) => Math.abs(x) > 1e-12) && u2.some((x) => Math.abs(x) > 1e-12);
  if (!usable) {
    const xs: number[] = []; const ys: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n;
      xs.push(Math.cos(t)); ys.push(Math.sin(t));
    }
    return { xs, ys, method: 'polar-ring-fallback', lossDeclaration: 'spectral embedding degenerate (disconnected/empty/zero-edge graph); deterministic polar ring fallback used' };
  }
  return {
    xs: u1, ys: u2,
    method: converged ? 'spectral-power-iteration' : 'spectral-power-iteration-bounded',
    lossDeclaration: converged
      ? '2D spectral projection of the normalized Laplacian retains the lowest-frequency geometry; higher modes dropped'
      : 'bounded power iteration (200 steps) completed without full convergence; projection retains the lowest-frequency geometry with residual loss',
  };
}

function scaleToRange(vals: number[], maxAbs: number): number[] {
  const m = vals.reduce((s, x) => Math.max(s, Math.abs(x)), 0);
  if (m < 1e-12 || maxAbs <= 0) return vals.map(() => 0);
  return vals.map((x) => (x / m) * maxAbs);
}

function numericMetaWeight(meta: Record<string, unknown>): number {
  let w = 0;
  for (const key of ['matchedRows', 'coverageRatio', 'amount', 'confidence', 'count', 'weight', 'quads', 'facts']) {
    const v = finiteNum(meta[key]);
    if (v !== undefined) w += Math.abs(v);
  }
  return w;
}

export function isAtgLayoutMode(v: unknown): v is AtgLayoutMode {
  return typeof v === 'string' && (ATG_LAYOUT_MODES as readonly string[]).includes(v);
}

function assertMode(mode: unknown): AtgLayoutMode {
  if (!isAtgLayoutMode(mode)) throw new Error('invalid-mode: expected one of ' + ATG_LAYOUT_MODES.join(', '));
  return mode;
}

// First primes for placeProxy shells (visual index only, not primality claims).
const PLACE_PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 113];
export function placeProxyFor(index: number): number {
  return PLACE_PRIMES[index] ?? (113 + (index - PLACE_PRIMES.length + 1) * 2 + 1);
}

type RawSite = { id: string; label: string; kind: AtgSiteKind; layer: string; meta: Record<string, unknown>; rid?: string; lifecycle?: string; basePoint?: AtgPoint };
type RawEdge = { from: string; to: string; kind: string; label: string; meta: Record<string, unknown> };

function normalizeKind(kind: unknown, layer: unknown): AtgSiteKind {
  const k = typeof kind === 'string' ? kind : typeof layer === 'string' ? layer : 'other';
  if (k === 'connector' || k === 'object-type' || k === 'fact' || k === 'join' || k === 'rdf-subject' || k === 'subject') return k;
  if (k === 'objectType' || k === 'type') return 'object-type';
  return 'other';
}

function sitesFromGraph(graph: AtgGraphInput): { sites: RawSite[]; edges: RawEdge[]; basisCid: string | null } {
  const nodeList = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edgeList = Array.isArray(graph?.edges) ? graph.edges : [];
  const sites: RawSite[] = [];
  const seen = new Set<string>();
  for (const raw of nodeList) {
    if (!isRecord(raw)) continue;
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const meta = isRecord(raw.meta) ? (raw.meta as Record<string, unknown>) : {};
    sites.push({
      id,
      label: typeof raw.label === 'string' ? raw.label : id,
      kind: normalizeKind(raw.kind, raw.layer),
      layer: typeof raw.layer === 'string' ? raw.layer : typeof raw.kind === 'string' ? raw.kind : 'other',
      meta,
    });
    if (sites.length >= ATG_MAX_SITES) break;
  }
  const edges: RawEdge[] = [];
  for (const raw of edgeList) {
    if (!isRecord(raw)) continue;
    const from = typeof raw.from === 'string' ? raw.from : typeof raw.source === 'string' ? raw.source : '';
    const to = typeof raw.to === 'string' ? raw.to : typeof raw.target === 'string' ? raw.target : '';
    if (!from || !to || !seen.has(from) || !seen.has(to)) continue;
    edges.push({
      from, to,
      kind: typeof raw.kind === 'string' ? raw.kind : 'edge',
      label: typeof raw.label === 'string' ? raw.label : '',
      meta: isRecord(raw.meta) ? (raw.meta as Record<string, unknown>) : {},
    });
  }
  return { sites, edges, basisCid: typeof graph?.basisCid === 'string' ? graph.basisCid : null };
}

function sitesFromPositionMap(map: PositionMap, axisSetRef?: string): { sites: RawSite[]; edges: RawEdge[]; basisCid: string | null; rid: string | null } {
  const projection = positionMapProjection(map, axisSetRef ?? map.defaultAxisSetRid ?? map.defaultAxisSetId);
  const sites: RawSite[] = [];
  const edges: RawEdge[] = [];
  for (const pt of projection.points) {
    const id = pt.rid + ':' + pt.lifecycle;
    sites.push({
      id, label: pt.label, kind: 'subject', layer: 'subject', meta: { lifecycle: pt.lifecycle },
      rid: pt.rid, lifecycle: pt.lifecycle,
      basePoint: { x: pt.x, y: pt.y, z: pt.lifecycle === 'proposed' ? 12 : 0 },
    });
  }
  for (const v of map.deltaVectors) {
    if (v.axisSetRid !== projection.axisSet.rid) continue;
    edges.push({ from: v.subjectRid + ':accepted', to: v.subjectRid + ':proposed', kind: 'delta', label: 'accepted->proposed', meta: {} });
  }
  const basisCid = map.basisRefs.find((b) => /^(bafy|bafk|bafz|Qm)/.test(b)) ?? map.basisRefs[0] ?? null;
  return { sites, edges, basisCid, rid: map.rid };
}

function placeLabelFor(kind: AtgSiteKind, layer: string, meta: Record<string, unknown>): string {
  if (kind === 'connector') return 'place:connector';
  if (kind === 'object-type') return 'place:object-type';
  if (kind === 'fact') {
    const src = typeof meta['ontology/source'] === 'string' ? meta['ontology/source'] : null;
    return src ? 'place:fact/' + src : 'place:fact';
  }
  if (kind === 'subject') return 'place:subject';
  return 'place:' + (layer || 'other');
}

function stratumFor(kind: AtgSiteKind, lifecycle?: string): string {
  if (lifecycle === 'accepted') return 'accepted';
  if (lifecycle === 'proposed') return 'proposed';
  if (kind === 'connector') return 'connector';
  if (kind === 'object-type') return 'object-type';
  if (kind === 'fact') return 'fact';
  return 'other';
}

function buildFactors(siteIds: string[], byId: Map<string, AtgPoint & { kind: AtgSiteKind; lifecycle?: string }>, edges: RawEdge[], opts: { positionMap?: boolean }): { id: string; kind: string; siteIds: string[] }[] {
  const factors: { id: string; kind: string; siteIds: string[] }[] = [];
  const push = (kind: string, ids: string[]) => {
    const uniq = [...new Set(ids)].filter((id) => byId.has(id));
    if (uniq.length === 0) return;
    if (factors.length >= ATG_MAX_FACTORS) return;
    factors.push({ id: kind + ':' + factors.length + ':' + uniq.join('+'), kind, siteIds: uniq });
  };
  const incident = new Map<string, string[]>();
  for (const e of edges) {
    const a = incident.get(e.from) ?? []; a.push(e.to); incident.set(e.from, a);
    const b = incident.get(e.to) ?? []; b.push(e.from); incident.set(e.to, b);
  }
  // Per-edge 2-site factors (bounded).
  for (const e of edges) push('join-site', [e.from, e.to]);
  if (opts.positionMap) {
    // Each subject accepted->proposed delta (2-site) already covered; add the
    // axis-set hull across all subjects as one multi-site factor.
    push('axis-set-hull', siteIds);
  } else {
    // Connector ego-factors and object-type ego-factors.
    const sorted = [...siteIds].sort();
    for (const id of sorted) {
      const site = byId.get(id);
      if (!site) continue;
      if (site.kind === 'connector' || site.kind === 'object-type') {
        const nbrs = (incident.get(id) ?? []).slice(0, 12);
        push(site.kind === 'connector' ? 'connector-cell' : 'object-type-cell', [id, ...nbrs]);
      }
    }
  }
  return factors;
}

function materializeFactors(raw: { id: string; kind: string; siteIds: string[] }[], byId: Map<string, AtgPoint>): AtgFactor[] {
  return raw.map((f) => {
    const points = f.siteIds.map((id) => byId.get(id)!).filter(Boolean);
    const mw = meanWidthOf(points);
    return {
      id: f.id, kind: f.kind, siteIds: [...f.siteIds], points,
      centroid: centroidOf(points), hull2d: mw.hull2d,
      meanWidth: mw.meanWidth, xyHalfPerimeter: mw.xyHalfPerimeter,
      ...(mw.sampleCount ? { sampleCount: mw.sampleCount } : {}),
      formula: mw.formula, lossDeclaration: mw.lossDeclaration,
    };
  });
}

function totalMeanWidth(factors: AtgFactor[]): number {
  return round6(factors.reduce((s, f) => s + f.meanWidth, 0));
}

// Deterministic relaxation: attract factor sites toward their centroid,
// repel near-coincident sites, anchor lightly to the spectral position.
function relaxPoints(points: Map<string, AtgPoint>, anchor: Map<string, AtgPoint>, rawFactors: { siteIds: string[] }[], iterations = 24): void {
  const ids = [...points.keys()];
  for (let iter = 0; iter < iterations; iter++) {
    const step = 0.12 * Math.pow(0.92, iter);
    const force = new Map<string, AtgPoint>();
    for (const id of ids) force.set(id, { x: 0, y: 0, z: 0 });
    for (const f of rawFactors) {
      const pts = f.siteIds.map((id) => points.get(id)!).filter(Boolean);
      if (pts.length < 2) continue;
      const c = centroidOf(pts);
      for (const id of f.siteIds) {
        const p = points.get(id)!; const fc = force.get(id)!;
        fc.x += (c.x - p.x) * 0.5; fc.y += (c.y - p.y) * 0.5; fc.z += (c.z - p.z) * 0.25;
      }
    }
    // Inverse-distance repulsion among all pairs (bounded: sites <= 500).
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = points.get(ids[i]!)!; const b = points.get(ids[j]!)!;
        const dx = a.x - b.x; const dy = a.y - b.y; const dz = a.z - b.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1e-9) continue;
        const d = Math.sqrt(d2);
        if (d >= 8) continue;
        const mag = (8 - d) / Math.max(d, 0.001) * 0.15;
        const ux = dx / d; const uy = dy / d; const uz = dz / d;
        const fa = force.get(ids[i]!)!; const fb = force.get(ids[j]!)!;
        fa.x += ux * mag; fa.y += uy * mag; fa.z += uz * mag;
        fb.x -= ux * mag; fb.y -= uy * mag; fb.z -= uz * mag;
      }
    }
    for (const id of ids) {
      const p = points.get(id)!; const fc = force.get(id)!; const an = anchor.get(id)!;
      p.x += fc.x * step + (an.x - p.x) * 0.02;
      p.y += fc.y * step + (an.y - p.y) * 0.02;
      p.z += fc.z * step + (an.z - p.z) * 0.02;
    }
  }
}

/**
 * Build an ATG layout from a canonical graph object or a PositionMap.
 * Pure and deterministic: identical input yields byte-identical output.
 */
export function buildAtgLayout(input: { graph?: AtgGraphInput; positionMap?: PositionMap; axisSetRef?: string; mode?: AtgLayoutMode | string; maxNodes?: number }): AtgLayoutResult {
  const mode = assertMode(input.mode ?? 'hilbert-3d');
  const isPositionMap = !!input.positionMap && !input.graph;
  let rawSites: RawSite[]; let rawEdges: RawEdge[]; let basisCid: string | null; let rid: string | null = null;
  if (isPositionMap) {
    const r = sitesFromPositionMap(input.positionMap!, input.axisSetRef);
    rawSites = r.sites; rawEdges = r.edges; basisCid = r.basisCid; rid = r.rid;
  } else if (input.graph) {
    const r = sitesFromGraph(input.graph);
    rawSites = r.sites; rawEdges = r.edges; basisCid = r.basisCid;
  } else if (input.positionMap) {
    const r = sitesFromPositionMap(input.positionMap, input.axisSetRef);
    rawSites = r.sites; rawEdges = r.edges; basisCid = r.basisCid; rid = r.rid;
  } else {
    rawSites = []; rawEdges = []; basisCid = null;
  }
  const maxNodes = input.maxNodes && Number.isInteger(input.maxNodes) && input.maxNodes > 0 ? Math.min(input.maxNodes, ATG_MAX_SITES) : ATG_MAX_SITES;
  if (rawSites.length > maxNodes) rawSites = rawSites.slice(0, maxNodes);
  const ids = rawSites.map((s) => s.id);
  const indexOf = new Map(ids.map((id, i) => [id, i] as const));
  const spectralEdges = rawEdges.map((e) => ({ a: indexOf.get(e.from) ?? -1, b: indexOf.get(e.to) ?? -1, w: 1 })).filter((e) => e.a >= 0 && e.b >= 0);
  const degree = new Array<number>(ids.length).fill(0);
  for (const e of rawEdges) {
    const a = indexOf.get(e.from); const b = indexOf.get(e.to);
    if (a !== undefined) degree[a] = (degree[a] ?? 0) + 1;
    if (b !== undefined && b !== a) degree[b] = (degree[b] ?? 0) + 1;
  }
  const heights = rawSites.map((s, i) => Math.log(1 + (degree[i] ?? 0) + numericMetaWeight(s.meta)));
  const hMax = heights.reduce((m, x) => Math.max(m, x), 0);
  const ZMAX = 110;
  const heightScaled = heights.map((h) => (hMax > 1e-12 ? (h / hMax) * ZMAX : 0));

  // Place proxies: distinct place labels in sorted order get sequential primes.
  const placeLabels = [...new Set(rawSites.map((s) => placeLabelFor(s.kind, s.layer, s.meta)))].sort();
  const placeIndex = new Map(placeLabels.map((l, i) => [l, i] as const));

  let points = new Map<string, AtgPoint>();
  let method = ''; let lossDeclaration = '';
  let relaxation: AtgLayoutResult['relaxation'];
  let productFormulaBalance: AtgLayoutResult['productFormulaBalance'];

  const radiusScale = 140;
  if (mode === 'adelic-shells') {
    // Concentric ultrametric shells per place; angle from spectral order.
    const spec = spectralEmbedding(ids, spectralEdges);
    const xs = scaleToRange(spec.xs, radiusScale); const ys = scaleToRange(spec.ys, radiusScale);
    for (let i = 0; i < rawSites.length; i++) {
      const s = rawSites[i]!;
      const pIdx = placeIndex.get(placeLabelFor(s.kind, s.layer, s.meta)) ?? 0;
      const shellR = 22 + pIdx * 24;
      const ang = Math.atan2(ys[i] ?? 0, xs[i] ?? 0);
      // radial jitter from height keeps sites distinct deterministically
      const r = shellR + (heightScaled[i] ?? 0) * 0.15;
      // Lifecycle stratum offset keeps accepted/proposed twins from collapsing
      // onto the same shell point (position maps share one place label).
      const stratumOffset = s.lifecycle === 'proposed' ? 14 : s.lifecycle === 'accepted' ? -7 : 0;
      const rr = r + stratumOffset;
      points.set(s.id, { x: round6(Math.cos(ang) * rr), y: round6(Math.sin(ang) * rr), z: round6((heightScaled[i] ?? 0) + stratumOffset) });
    }
    method = 'adelic-shells-proxy (spectral angle on place shells)';
    lossDeclaration = 'placeProxy shells are a visual ultrametric index, not arithmetic primality or a real valuation; global height is a log-degree proxy';
    const globalSum = round6(heights.reduce((a, b) => a + b, 0));
    const localSum = round6(rawSites.reduce((acc, s, i) => acc + Math.log(placeProxyFor(placeIndex.get(placeLabelFor(s.kind, s.layer, s.meta)) ?? 0)), 0));
    const denom = Math.max(1e-12, globalSum + localSum);
    productFormulaBalance = {
      globalLogHeightSum: globalSum,
      localPlaceWeightSum: localSum,
      normalizedBalance: round6((globalSum - localSum) / denom),
      definition: 'normalized balance = (sum log(1+degree+w) - sum log(placeProxy)) / (sum log(1+degree+w) + sum log(placeProxy)); a proxy view of the product-formula coupling, not an equality proof',
      lossDeclaration: 'proxy weights only; placeProxy is a sequential prime-labelled shell index, not a valuation',
    };
  } else if (mode === 'layered-tensor' || mode === 'mean-width-relaxed' || mode === 'hilbert-3d') {
    if (isPositionMap && rawSites.every((s) => s.basePoint)) {
      // Position-map sites are centered on the [0,100] axis midpoint (50,50)
      // and scaled to the world radius; canonical values stay in canonicalPoint.
      for (let i = 0; i < rawSites.length; i++) {
        const bp = rawSites[i]!.basePoint!;
        const cx = (bp.x - 50) * 2.4;
        const cy = (bp.y - 50) * 2.4;
        const cz = (bp.z + (heightScaled[i] ?? 0) * 0.1) * 2.4;
        points.set(rawSites[i]!.id, { x: round6(cx), y: round6(cy), z: round6(cz) });
      }
      method = 'position-map-centered-xy + lifecycle-height';
      lossDeclaration = 'position-map canonical [0,100] values preserved in canonicalPoint; display point centered at (0,0) and scaled x2.4; z carries lifecycle and a small height proxy';
    } else {
      const spec = spectralEmbedding(ids, spectralEdges);
      const xs = scaleToRange(spec.xs, radiusScale); const ys = scaleToRange(spec.ys, radiusScale);
      for (let i = 0; i < rawSites.length; i++) {
        points.set(rawSites[i]!.id, { x: round6(xs[i] ?? 0), y: round6(ys[i] ?? 0), z: round6(heightScaled[i] ?? 0) });
      }
      method = spec.method; lossDeclaration = spec.lossDeclaration;
    }
    if (mode === 'layered-tensor') {
      // Re-stack z by stratum plane.
      const plane = (s: RawSite): number => {
        if (s.lifecycle === 'proposed') return 95;
        if (s.lifecycle === 'accepted') return 0;
        if (s.kind === 'connector') return 95;
        if (s.kind === 'object-type') return 48;
        if (s.kind === 'fact') return 0;
        return 24;
      };
      for (const s of rawSites) {
        const p = points.get(s.id)!;
        p.z = round6(plane(s) + (heightScaled[indexOf.get(s.id) ?? 0] ?? 0) * 0.12);
      }
      method = (method ? method + ' + ' : '') + 'layered-tensor-strata';
      lossDeclaration = lossDeclaration + '; z quantized onto connector/object-type/fact (or accepted/proposed) stratum planes';
    }
  }

  // Factors from the initial embedding.
  const byIdForFactors = new Map<string, AtgPoint & { kind: AtgSiteKind; lifecycle?: string }>();
  for (const s of rawSites) {
    const p = points.get(s.id)!;
    byIdForFactors.set(s.id, { ...p, kind: s.kind, lifecycle: s.lifecycle });
  }
  let rawFactors = buildFactors(ids, byIdForFactors, rawEdges, { positionMap: isPositionMap });

  if (mode === 'mean-width-relaxed') {
    const before = materializeFactors(rawFactors, points);
    const initialTotal = totalMeanWidth(before);
    const anchor = new Map(points);
    relaxPoints(points, anchor, rawFactors);
    // Round after relaxation for byte-identical determinism.
    for (const [id, p] of points) points.set(id, { x: round6(p.x), y: round6(p.y), z: round6(p.z) });
    const after = materializeFactors(rawFactors, points);
    const relaxedTotal = totalMeanWidth(after);
    relaxation = {
      initialTotalMeanWidth: initialTotal,
      relaxedTotalMeanWidth: relaxedTotal,
      iterationCount: 24,
      converged: relaxedTotal <= initialTotal,
      delta: round6(relaxedTotal - initialTotal),
    };
    method = (method ? method + ' + ' : '') + 'mean-width-relaxed (24 deterministic iterations)';
  }

  const factors = materializeFactors(rawFactors, points);
  const sites: AtgSite[] = rawSites.map((s, i) => {
    const p = points.get(s.id)!;
    const placeIdx = placeIndex.get(placeLabelFor(s.kind, s.layer, s.meta)) ?? 0;
    return {
      id: s.id, label: s.label, kind: s.kind, layer: s.layer,
      degree: degree[i] ?? 0,
      height: round6(heights[i] ?? 0),
      archimedeanHeight: round6(heights[i] ?? 0),
      placeProxy: placeProxyFor(placeIdx),
      placeLabel: placeLabelFor(s.kind, s.layer, s.meta),
      stratum: stratumFor(s.kind, s.lifecycle),
      point: { x: round6(p.x), y: round6(p.y), z: round6(p.z) },
      ...(s.basePoint ? { canonicalPoint: { x: round6(s.basePoint.x), y: round6(s.basePoint.y), z: round6(s.basePoint.z) } } : {}),
      ...(s.rid ? { rid: s.rid } : {}),
      ...(s.lifecycle ? { lifecycle: s.lifecycle } : {}),
      meta: s.meta,
    };
  });
  const edges: AtgEdge[] = rawEdges.map((e, i) => {
    const a = points.get(e.from)!; const b = points.get(e.to)!;
    return { id: 'e' + (i + 1), from: e.from, to: e.to, kind: e.kind, label: e.label, length: a && b ? round6(dist3(a, b)) : 0, meta: e.meta };
  });
  const totalMW = totalMeanWidth(factors);
  const maxMW = factors.reduce((m, f) => Math.max(m, f.meanWidth), 0);
  const avgEdge = edges.length ? round6(edges.reduce((s, e) => s + e.length, 0) / edges.length) : 0;
  const hMin = heights.length ? Math.min(...heights) : 0;
  const hMaxV = heights.length ? Math.max(...heights) : 0;
  const framing = (() => {
    if (sites.length === 0) return { center: { x: 0, y: 0, z: 0 }, radius: 1, worldRadius: radiusScale, canonicalCenter: { x: 0, y: 0, z: 0 } };
    let cx = 0; let cy = 0; let cz = 0;
    for (const s of sites) { cx += s.point.x; cy += s.point.y; cz += s.point.z; }
    cx /= sites.length; cy /= sites.length; cz /= sites.length;
    let r = 0;
    for (const s of sites) r = Math.max(r, Math.hypot(s.point.x - cx, s.point.y - cy, s.point.z - cz));
    return { center: { x: round6(cx), y: round6(cy), z: round6(cz) }, radius: round6(Math.max(r, 1)), worldRadius: radiusScale, canonicalCenter: { x: 50, y: 50, z: 0 } };
  })();

  return {
    schema: ATG_LAYOUT_SCHEMA,
    version: ATG_LAYOUT_VERSION,
    declaration: ATG_LAYOUT_DECLARATION,
    mode,
    method: method || 'deterministic-ring',
    lossDeclaration: lossDeclaration || 'deterministic projection; see per-factor loss declarations',
    basisCid,
    rid,
    framing,
    ...(isPositionMap && input.positionMap ? { axisSetRid: positionMapProjection(input.positionMap, input.axisSetRef ?? input.positionMap.defaultAxisSetRid ?? input.positionMap.defaultAxisSetId).axisSet.rid } : {}),
    stats: {
      siteCount: sites.length, edgeCount: edges.length, factorCount: factors.length,
      totalMeanWidth: totalMW, maxFactorMeanWidth: round6(maxMW), avgEdgeLength: avgEdge,
      heightRange: { min: round6(hMin), max: round6(hMaxV) },
      basisCid, schema: ATG_LAYOUT_SCHEMA,
    },
    sites, edges, factors,
    ...(relaxation ? { relaxation } : {}),
    ...(productFormulaBalance ? { productFormulaBalance } : {}),
    designDecisions: [atgLayoutProjectionDecision(), atgRootSurfaceDecision()],
  };
}

// ---- DesignDecisions (design-default@2026-12-18.2, pinned policy) ----
function buildDecision(opts: {
  decisionId: string; question: string; options: { id: string; title: string }[];
  scoreFor: (optionId: string, criterionId: string) => { score: number; evidence: string[] };
  observedAt: string;
}): AtgDesignDecision {
  const criteria = canonicalDesignCriteria();
  const options = opts.options.map((o) => ({ id: o.id, title: o.title, gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } }));
  const scores: AtgDesignDecision['scores'] = [];
  for (const o of options) {
    for (const c of criteria) {
      const s = opts.scoreFor(o.id, c.id);
      scores.push({ optionId: o.id, criterionId: c.id, score: s.score, evidence: s.evidence });
    }
  }
  const draft: AtgDesignDecision = {
    decisionId: opts.decisionId,
    question: opts.question,
    scope: ATG_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options,
    scores,
    totals: [], ranking: [], chosenOptionId: '',
    gateClass: 'a', gateRoute: 'inside-existing-authority', requiresOwner: false, outcome: 'agent-executes',
    hold: false, secretsLogged: false, mutatesPort8788: false,
    observedAt: opts.observedAt, inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, { decisionId: opts.decisionId, scope: ATG_SCOPE });
  return {
    ...draft,
    totals: computed.totals, ranking: computed.ranking,
    chosenOptionId: computed.winner ?? '',
    gateClass: computed.gateClass ?? 'a', gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

const EV = {
  throughput: 'deterministic ATG layout recomputes identically in node --test; seam verified without WebGL on the seeded graph',
  reversibility: 'one pure .mts module behind a new read-only route; rollback is a revert with no data migration',
  canonical: 'single canonical .mts projection (yataverse.ontology.atg-layout/v1) feeding worker JSON and the React/deck.gl viewer',
  containment: 'owned repository only; assessment-only projection, no execution, no storage or identity change',
  simplicity: 'pure TypeScript with no new runtime dependency beyond pinned deck.gl 9.4.2',
  cost: 'no paid service or new runtime; all code is local and static',
};

export function atgLayoutProjectionDecision(): AtgDesignDecision {
  const table: Record<string, Record<string, number>> = {
    'a-atg-hilbert-meanwidth': { 'verified-goal-throughput': 9, reversibility: 8, 'canonical-source-alignment': 10, 'impact-containment': 8, 'operational-simplicity': 6, 'cost-performance': 10 },
    'b-spring-force': { 'verified-goal-throughput': 6, reversibility: 7, 'canonical-source-alignment': 5, 'impact-containment': 7, 'operational-simplicity': 7, 'cost-performance': 10 },
    'c-static-svg-grid': { 'verified-goal-throughput': 3, reversibility: 6, 'canonical-source-alignment': 4, 'impact-containment': 5, 'operational-simplicity': 8, 'cost-performance': 10 },
  };
  const evidence: Record<string, string> = {
    'verified-goal-throughput': EV.throughput,
    reversibility: EV.reversibility,
    'canonical-source-alignment': EV.canonical,
    'impact-containment': EV.containment,
    'operational-simplicity': EV.simplicity,
    'cost-performance': EV.cost,
  };
  return buildDecision({
    decisionId: ATG_LAYOUT_PROJECTION_DECISION_ID,
    question: 'Which deterministic spatial projection should render the Yataverse ontology graph as an ATG-inspired 3D tensor space (AWAI-4615)?',
    observedAt: '2026-12-21T00:00:00.000Z',
    options: [
      { id: 'a-atg-hilbert-meanwidth', title: 'ATG Hilbert spectral embedding + convex-hull mean-width cost in 3D' },
      { id: 'b-spring-force', title: 'Pure spring force-directed 2D/3D layout' },
      { id: 'c-static-svg-grid', title: 'Static layered SVG grid' },
    ],
    scoreFor: (optionId, criterionId) => {
      const score = table[optionId]?.[criterionId] ?? 5;
      const extra = optionId === 'a-atg-hilbert-meanwidth'
        ? ' ATG honesty declaration and per-factor mean-width formulas are emitted with the layout.'
        : optionId === 'b-spring-force'
          ? ' Spring layout drops the tensor-factor mean-width semantics the owner requested.'
          : ' Static SVG cannot orbit, zoom or inspect tensor factors in 3D.';
      return { score, evidence: [(evidence[criterionId] ?? EV.throughput) + extra] };
    },
  });
}

export function atgRootSurfaceDecision(): AtgDesignDecision {
  // Existing contract: test/ontology-security.test.mts L-2 asserts GET / CSP
  // script-src 'none'. That is a binding contract test, so the root stays
  // script-free and is redesigned as a dark server-rendered observatory with
  // a prominent CTA to the interactive deck.gl viewer. See decision evidence.
  const table: Record<string, Record<string, number>> = {
    'a-embed-deckgl-on-root': { 'verified-goal-throughput': 7, reversibility: 4, 'canonical-source-alignment': 6, 'impact-containment': 3, 'operational-simplicity': 4, 'cost-performance': 10 },
    'b-dark-static-root-plus-deckgl-viewer': { 'verified-goal-throughput': 9, reversibility: 9, 'canonical-source-alignment': 9, 'impact-containment': 9, 'operational-simplicity': 8, 'cost-performance': 10 },
  };
  const evidence: Record<string, string> = {
    'verified-goal-throughput': 'test/ontology-security.test.mts L-2 mandates script-src \'none\' on GET /; option b keeps every contract green while the sleek dark root CTAs into the full deck.gl observatory',
    reversibility: 'option b touches only the server-rendered home HTML/CSS; rollback is a single-route revert with no CSP or bundle change on /',
    'canonical-source-alignment': 'home preview is rendered from the same yataverse.ontology.atg-layout/v1 projection as the viewer JSON',
    'impact-containment': 'option a would break the strict root CSP contract and widen the public root attack surface; option b contains change to the home renderer',
    'operational-simplicity': 'option b reuses the existing self-hosted React/deck.gl bundle on /ontology/viewer instead of shipping a second root bundle',
    'cost-performance': EV.cost,
  };
  return buildDecision({
    decisionId: ATG_ROOT_SURFACE_DECISION_ID,
    question: 'Should the live ATG deck.gl observatory be embedded directly on / or kept on /ontology/viewer with a redesigned dark static root (AWAI-4615)?',
    observedAt: '2026-12-21T00:00:00.000Z',
    options: [
      { id: 'a-embed-deckgl-on-root', title: 'Embed the live deck.gl observatory directly on / (script-src self)' },
      { id: 'b-dark-static-root-plus-deckgl-viewer', title: 'Keep / script-free (script-src none) as a dark ATG observatory with server-rendered SVG preview; full interactive deck.gl on /ontology/viewer' },
    ],
    scoreFor: (optionId, criterionId) => ({
      score: table[optionId]?.[criterionId] ?? 5,
      evidence: [(evidence[criterionId] ?? EV.throughput) + (optionId === 'a-embed-deckgl-on-root' ? ' Requires removing the L-2 script-src none contract on /.' : ' Preserves data-*, /llms.txt, CID form and all route links on /.')],
    }),
  });
}

export function recomputeAtgDesignDecision(decision: AtgDesignDecision) {
  return recomputeDesignDecisionFor(decision, { decisionId: decision.decisionId, scope: ATG_SCOPE });
}
