// Shared ATG layout types for the React/deck.gl observatory (AWAI-4615 + AWAI-4700).
// Structural mirror of ontology/atg-layout/atg-layout.mts output; the pure
// engine stays the single source of layout truth.
import { jewelColorForSite, type YataverseTheme } from './theme.mjs';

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
  connector: [185, 56, 21, 245],
  'object-type': [109, 40, 217, 240],
  fact: [21, 128, 61, 240],
  join: [15, 118, 110, 240],
  subject: [109, 40, 217, 240],
  'rdf-subject': [15, 118, 110, 240],
  other: [29, 78, 216, 240],
};

export function atgKindColor(kind: string, lifecycle?: string, theme: YataverseTheme = 'paper'): AtgKindColor {
  return jewelColorForSite({ kind, lifecycle }, theme).rgb;
}

export function atgSiteColor(site: AtgSite, theme: YataverseTheme = 'paper'): AtgKindColor {
  return jewelColorForSite(site, theme).rgb;
}

export function factorColor(factor: AtgFactor, theme: YataverseTheme = 'paper'): AtgKindColor {
  if (theme === 'night') {
    if (factor.kind === 'axis-set-hull') return [167, 139, 250, 44];
    if (factor.kind === 'connector-cell') return [249, 115, 22, 42];
    if (factor.kind === 'object-type-cell') return [167, 139, 250, 42];
    if (factor.kind === 'join-site') return [251, 191, 36, 38];
    return [96, 165, 250, 36];
  }
  if (factor.kind === 'axis-set-hull') return [109, 40, 217, 26];
  if (factor.kind === 'connector-cell') return [185, 56, 21, 24];
  if (factor.kind === 'object-type-cell') return [109, 40, 217, 24];
  if (factor.kind === 'join-site') return [180, 83, 9, 22];
  return [29, 78, 216, 22];
}
