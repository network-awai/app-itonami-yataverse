// Shared ATG layout types for the React/deck.gl observatory (AWAI-4615).
// Structural mirror of ontology/atg-layout/atg-layout.mts output; the pure
// engine stays the single source of layout truth.
export type AtgPoint = { x: number; y: number; z: number };
export type AtgSite = {
  id: string; label: string; kind: string; layer: string; degree: number;
  height: number; archimedeanHeight: number; placeProxy: number; placeLabel: string;
  stratum: string; point: AtgPoint; canonicalPoint?: AtgPoint; rid?: string; lifecycle?: string;
  meta?: Record<string, unknown>;
};
export type AtgEdge = { id: string; from: string; to: string; kind: string; label: string; length: number; meta?: Record<string, unknown> };
export type AtgFactor = {
  id: string; kind: string; siteIds: string[]; points: AtgPoint[]; centroid: AtgPoint;
  hull2d: { x: number; y: number }[]; meanWidth: number; xyHalfPerimeter: number;
  formula: string; sampleCount?: number; lossDeclaration: string;
};
export type AtgLayout = {
  schema: string; version: number; declaration: string; mode: string; method: string; lossDeclaration: string;
  basisCid: string | null; rid: string | null; axisSetRid?: string;
  framing?: { center: AtgPoint; radius: number; worldRadius: number; canonicalCenter: AtgPoint };
  stats: { siteCount: number; edgeCount: number; factorCount: number; totalMeanWidth: number; maxFactorMeanWidth: number; avgEdgeLength: number; heightRange: { min: number; max: number }; basisCid: string | null; schema: string };
  sites: AtgSite[]; edges: AtgEdge[]; factors: AtgFactor[];
  relaxation?: { initialTotalMeanWidth: number; relaxedTotalMeanWidth: number; iterationCount: number; converged: boolean; delta: number };
  productFormulaBalance?: { globalLogHeightSum: number; localPlaceWeightSum: number; normalizedBalance: number; definition: string; lossDeclaration: string };
  designDecisions?: unknown[];
};
export type AtgKindColor = [number, number, number, number];
export const ATG_KIND_COLORS: Record<string, AtgKindColor> = {
  connector: [56, 189, 248, 235],
  'object-type': [167, 139, 250, 235],
  fact: [52, 211, 153, 235],
  join: [251, 191, 36, 235],
  subject: [167, 139, 250, 235],
  'rdf-subject': [251, 191, 36, 235],
  other: [148, 163, 184, 235],
};
export function atgKindColor(kind: string, lifecycle?: string): AtgKindColor {
  if (lifecycle === 'proposed') return [251, 191, 36, 240];
  if (lifecycle === 'accepted') return [56, 189, 248, 240];
  return ATG_KIND_COLORS[kind] ?? ATG_KIND_COLORS.other!;
}
export function factorColor(factor: AtgFactor): AtgKindColor {
  if (factor.kind === 'axis-set-hull') return [167, 139, 250, 70];
  if (factor.kind === 'connector-cell') return [56, 189, 248, 70];
  if (factor.kind === 'object-type-cell') return [167, 139, 250, 70];
  if (factor.kind === 'join-site') return [251, 191, 36, 55];
  return [52, 211, 153, 60];
}
