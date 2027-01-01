// AWAI-5045: Continuous 14-band seamless scale controller (L4 <-> L-4) with
// 0.18 log10 hysteresis, 0.35 log10 smoothstep cross-fade, continuous pitch curve
// (0° L-0.5 -> 18° L-1 -> 38° L-1.5 -> 52° L-2 -> 58° L-2.5 -> 64° L-3),
// smooth PLATEAU 3D building rise (0 -> 1), Globe<->Map handoff detection, and
// lightweight WGS84 Japan/Tokyo Bay/Sumida backdrop geometry (0 external tiles).
// Murakumo Qwen4 legend copy PROMPT_SHA256: 6f50691647f855d7e6290e356021fdb9f3f711ae3d1927e60ac4c2f9ee6e426e
// Pure module: zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import type { UnifiedScaleId } from './continuous-scale-zoom.mts';

export const SEAMLESS_HYSTERESIS_LOG10 = 0.18 as const;
export const SEAMLESS_FADE_PAD_LOG10 = 0.35 as const;

export const SEAMLESS_SCALE_BANDS = Object.freeze([
  'L-4',
  'L-3',
  'L-2.5',
  'L-2',
  'L-1.5',
  'L-1',
  'L-0.5',
  'L0',
  'L0.5',
  'L1',
  'L2',
  'L3',
  'L4',
] as const);

export type SeamlessScaleBandId = (typeof SEAMLESS_SCALE_BANDS)[number];

export type SeamlessRendererKind =
  | 'object-drawer'
  | 'persistent-map'
  | 'globe'
  | 'orbit';

export interface SeamlessBandSpec {
  readonly id: SeamlessScaleBandId;
  readonly label: string;
  readonly shortLabel: string;
  readonly isBridge: boolean;
  readonly minLog10Km: number;
  readonly maxLog10Km: number;
  readonly nominalLog10Km: number;
  readonly nominalZoom: number;
  readonly targetPitchDeg: number;
  readonly targetBearingDeg: number;
  readonly defaultCenter: readonly [lon: number, lat: number];
  readonly renderer: SeamlessRendererKind;
  readonly legacyScale: UnifiedScaleId;
}

export const SEAMLESS_BAND_SPECS: readonly SeamlessBandSpec[] = Object.freeze([
  Object.freeze({
    id: 'L-4',
    label: 'L-4 Graph',
    shortLabel: 'Graph',
    isBridge: false,
    minLog10Km: -Infinity,
    maxLog10Km: -Infinity,
    nominalLog10Km: -1.4,
    nominalZoom: 17.5,
    targetPitchDeg: 64,
    targetBearingDeg: -22,
    defaultCenter: Object.freeze([139.7676, 35.6801] as const),
    renderer: 'object-drawer',
    legacyScale: 'tokyo-street',
  }),
  Object.freeze({
    id: 'L-3',
    label: 'L-3 Street',
    shortLabel: 'Street',
    isBridge: false,
    minLog10Km: -Infinity,
    maxLog10Km: -0.55,
    nominalLog10Km: -0.58,
    nominalZoom: 16.95,
    targetPitchDeg: 64,
    targetBearingDeg: -22,
    defaultCenter: Object.freeze([139.7676, 35.6801] as const),
    renderer: 'persistent-map',
    legacyScale: 'tokyo-street',
  }),
  Object.freeze({
    id: 'L-2.5',
    label: 'L-2.5 Block',
    shortLabel: 'Underground',
    isBridge: true,
    minLog10Km: -0.55,
    maxLog10Km: -0.15,
    nominalLog10Km: -0.28,
    nominalZoom: 15.85,
    targetPitchDeg: 58,
    targetBearingDeg: -18,
    defaultCenter: Object.freeze([139.7668, 35.6810] as const),
    renderer: 'persistent-map',
    legacyScale: 'tokyo-district',
  }),
  Object.freeze({
    id: 'L-2',
    label: 'L-2 3D Bldgs',
    shortLabel: 'PLATEAU',
    isBridge: false,
    minLog10Km: -0.15,
    maxLog10Km: 0.25,
    nominalLog10Km: -0.03,
    nominalZoom: 15.1,
    targetPitchDeg: 52,
    targetBearingDeg: -16,
    defaultCenter: Object.freeze([139.7660, 35.6814] as const),
    renderer: 'persistent-map',
    legacyScale: 'tokyo-district',
  }),
  Object.freeze({
    id: 'L-1.5',
    label: 'L-1.5 Ward',
    shortLabel: 'Flow',
    isBridge: true,
    minLog10Km: 0.25,
    maxLog10Km: 0.85,
    nominalLog10Km: 0.36,
    nominalZoom: 13.85,
    targetPitchDeg: 38,
    targetBearingDeg: -10,
    defaultCenter: Object.freeze([139.7655, 35.6795] as const),
    renderer: 'persistent-map',
    legacyScale: 'tokyo-city',
  }),
  Object.freeze({
    id: 'L-1',
    label: 'L-1 City',
    shortLabel: 'Tokyo',
    isBridge: false,
    minLog10Km: 0.85,
    maxLog10Km: 1.7,
    nominalLog10Km: 1.08,
    nominalZoom: 12.1,
    targetPitchDeg: 18,
    targetBearingDeg: -4,
    defaultCenter: Object.freeze([139.7662, 35.6812] as const),
    renderer: 'persistent-map',
    legacyScale: 'tokyo-city',
  }),
  Object.freeze({
    id: 'L-0.5',
    label: 'L-0.5 Japan',
    shortLabel: 'Japan',
    isBridge: true,
    minLog10Km: 1.7,
    maxLog10Km: 2.6,
    nominalLog10Km: 2.55,
    nominalZoom: 5.05,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([137.4, 36.2] as const),
    renderer: 'persistent-map',
    legacyScale: 'tokyo-city',
  }),
  Object.freeze({
    id: 'L0',
    label: 'L0 Earth',
    shortLabel: 'Earth',
    isBridge: false,
    minLog10Km: 2.6,
    maxLog10Km: 4.35,
    nominalLog10Km: 3.9,
    nominalZoom: 1.85,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([132, 24] as const),
    renderer: 'globe',
    legacyScale: 'earth',
  }),
  Object.freeze({
    id: 'L0.5',
    label: 'L0.5 Orbit',
    shortLabel: 'Orbit',
    isBridge: true,
    minLog10Km: 4.35,
    maxLog10Km: 4.85,
    nominalLog10Km: 4.55,
    nominalZoom: 0.55,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([138, 28] as const),
    renderer: 'globe',
    legacyScale: 'earth',
  }),
  Object.freeze({
    id: 'L1',
    label: 'L1 Moon',
    shortLabel: 'Moon',
    isBridge: false,
    minLog10Km: 4.85,
    maxLog10Km: 6.8,
    nominalLog10Km: 5.85,
    nominalZoom: 0,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([0, 0] as const),
    renderer: 'orbit',
    legacyScale: 'earth-moon',
  }),
  Object.freeze({
    id: 'L2',
    label: 'L2 Solar',
    shortLabel: 'Solar',
    isBridge: false,
    minLog10Km: 6.8,
    maxLog10Km: 12.6,
    nominalLog10Km: 9.8,
    nominalZoom: 0,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([0, 0] as const),
    renderer: 'orbit',
    legacyScale: 'solar-system',
  }),
  Object.freeze({
    id: 'L3',
    label: 'L3 Galaxy',
    shortLabel: 'Galaxy',
    isBridge: false,
    minLog10Km: 12.6,
    maxLog10Km: 18.6,
    nominalLog10Km: 17.8,
    nominalZoom: 0,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([0, 0] as const),
    renderer: 'orbit',
    legacyScale: 'milky-way',
  }),
  Object.freeze({
    id: 'L4',
    label: 'L4 Cosmos',
    shortLabel: 'Cosmos',
    isBridge: false,
    minLog10Km: 18.6,
    maxLog10Km: Infinity,
    nominalLog10Km: 21.8,
    nominalZoom: 0,
    targetPitchDeg: 0,
    targetBearingDeg: 0,
    defaultCenter: Object.freeze([0, 0] as const),
    renderer: 'orbit',
    legacyScale: 'cosmos',
  }),
]);

export const SEAMLESS_BAND_SPEC_MAP: Readonly<Record<SeamlessScaleBandId, SeamlessBandSpec>> = Object.freeze(
  SEAMLESS_BAND_SPECS.reduce<Record<string, SeamlessBandSpec>>((acc, spec) => {
    acc[spec.id] = spec;
    return acc;
  }, {}) as Record<SeamlessScaleBandId, SeamlessBandSpec>,
);

// Passive zoomable ladder (excludes on-demand L-4 semantic object drawer).
const ZOOMABLE_BAND_SPECS: readonly SeamlessBandSpec[] = Object.freeze(
  SEAMLESS_BAND_SPECS.filter((s) => s.id !== 'L-4'),
);

// Exact pitch ramp anchor targets ordered by ascending log10Km:
// L-3 (-0.58) -> 64°, L-2.5 (-0.28) -> 58°, L-2 (-0.03) -> 52°,
// L-1.5 (0.36) -> 38°, L-1 (1.08) -> 18°, L-0.5 (2.55) -> 0°.
const PITCH_ANCHORS: readonly (readonly [number, number])[] = Object.freeze([
  [-0.58, 64],
  [-0.28, 58],
  [-0.03, 52],
  [0.36, 38],
  [1.08, 18],
  [2.55, 0],
]);

// Web Mercator reference span at Tokyo latitude 35.68° for a ~1440px viewport width.
const TOKYO_MERCATOR_SPAN_AT_Z0_KM = 32_553 as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (!Number.isFinite(edge0) || !Number.isFinite(edge1) || !Number.isFinite(x)) return 0;
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function viewSpanKmFromMapZoom(zoom: number): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) return NaN;
  return TOKYO_MERCATOR_SPAN_AT_Z0_KM / Math.pow(2, zoom);
}

export function mapZoomFromViewSpanKm(spanKm: number): number {
  if (typeof spanKm !== 'number' || !Number.isFinite(spanKm) || spanKm <= 0) return NaN;
  return Math.log2(TOKYO_MERCATOR_SPAN_AT_Z0_KM / spanKm);
}

export function computeContinuousPitchDeg(log10Km: number): number {
  if (!Number.isFinite(log10Km)) return 0;
  if (log10Km <= PITCH_ANCHORS[0]![0]) return PITCH_ANCHORS[0]![1];
  if (log10Km >= PITCH_ANCHORS[PITCH_ANCHORS.length - 1]![0]) {
    return PITCH_ANCHORS[PITCH_ANCHORS.length - 1]![1];
  }
  for (let i = 0; i < PITCH_ANCHORS.length - 1; i += 1) {
    const [x0, y0] = PITCH_ANCHORS[i]!;
    const [x1, y1] = PITCH_ANCHORS[i + 1]!;
    if (log10Km >= x0 && log10Km <= x1) {
      const t = smoothstep(x0, x1, log10Km);
      return Math.round((y0 + (y1 - y0) * t) * 10) / 10;
    }
  }
  return 0;
}

export function computeBuildingElevationScale(log10Km: number): number {
  if (!Number.isFinite(log10Km)) return 0;
  if (log10Km >= 0.7) return 0;
  if (log10Km <= 0.05) return 1;
  return Math.round(smoothstep(0.7, 0.05, log10Km) * 1000) / 1000;
}

export interface SeamlessScaleBlendState {
  readonly viewSpanKm: number;
  readonly log10Km: number;
  readonly primaryBand: SeamlessScaleBandId;
  readonly bandWeights: Readonly<Record<SeamlessScaleBandId, number>>;
  readonly parentBackdropOpacity: number;
  readonly cameraPitchDeg: number;
  readonly buildingElevationScale: number;
  readonly isGlobeToMapHandoff: boolean;
  readonly renderer: SeamlessRendererKind;
}

function emptyWeights(): Record<SeamlessScaleBandId, number> {
  const w: Record<string, number> = {};
  for (const id of SEAMLESS_SCALE_BANDS) w[id] = 0;
  return w as Record<SeamlessScaleBandId, number>;
}

/**
 * Compute continuous smoothstep cross-fade weights (0.35 log10 pad),
 * pitch curve, building rise scale, and persistent parent backdrop opacity.
 * Fail-closed to L0 Earth on invalid / non-finite / <= 0 span.
 */
export function computeSeamlessScaleBlend(
  viewSpanKm: number,
  fadePadLog10: number = SEAMLESS_FADE_PAD_LOG10,
): SeamlessScaleBlendState {
  if (typeof viewSpanKm !== 'number' || !Number.isFinite(viewSpanKm) || viewSpanKm <= 0) {
    const weights = emptyWeights();
    weights.L0 = 1;
    return {
      viewSpanKm: 10_000,
      log10Km: 4.0,
      primaryBand: 'L0',
      bandWeights: weights,
      parentBackdropOpacity: 0,
      cameraPitchDeg: 0,
      buildingElevationScale: 0,
      isGlobeToMapHandoff: false,
      renderer: 'globe',
    };
  }

  const pad = Number.isFinite(fadePadLog10) && fadePadLog10 > 0 ? fadePadLog10 : SEAMLESS_FADE_PAD_LOG10;
  const log10Km = Math.log10(viewSpanKm);
  const weights = emptyWeights();
  let primaryBand: SeamlessScaleBandId = 'L0';
  let bestWeight = -1;
  let renderer: SeamlessRendererKind = 'globe';

  for (const spec of ZOOMABLE_BAND_SPECS) {
    const lo = Number.isFinite(spec.minLog10Km) ? spec.minLog10Km - pad : -Infinity;
    const hi = Number.isFinite(spec.maxLog10Km) ? spec.maxLog10Km + pad : Infinity;
    let w = 0;
    if (log10Km >= spec.minLog10Km && log10Km <= spec.maxLog10Km) {
      w = 1;
    } else if (log10Km > lo && log10Km < spec.minLog10Km) {
      w = smoothstep(lo, spec.minLog10Km, log10Km);
    } else if (log10Km > spec.maxLog10Km && log10Km < hi) {
      w = smoothstep(hi, spec.maxLog10Km, log10Km);
    }
    const rounded = Math.round(w * 1000) / 1000;
    weights[spec.id] = rounded;
    if (w > bestWeight) {
      bestWeight = w;
      primaryBand = spec.id;
      renderer = spec.renderer;
    }
  }

  // Keep parent coastlines, rail corridors & ward outlines grounded underneath L-2..L-3.
  const parentBackdropOpacity = log10Km < 0.85
    ? 0.24
    : log10Km < 1.7
      ? 0.32
      : 1.0;

  const isGlobeToMapHandoff = log10Km >= 2.25 && log10Km <= 2.75;

  return {
    viewSpanKm,
    log10Km,
    primaryBand,
    bandWeights: weights,
    parentBackdropOpacity,
    cameraPitchDeg: computeContinuousPitchDeg(log10Km),
    buildingElevationScale: computeBuildingElevationScale(log10Km),
    isGlobeToMapHandoff,
    renderer,
  };
}

export interface SeamlessZoomResolution {
  readonly nextBand: SeamlessScaleBandId;
  readonly changed: boolean;
  readonly direction: 'in' | 'out' | 'hold';
  readonly reason:
    | 'invalid-span-fail-closed'
    | 'within-band-range'
    | 'hysteresis-deadband-hold'
    | 'crossed-outward-threshold'
    | 'crossed-inward-threshold';
  readonly viewSpanKm: number;
  readonly log10Km: number | null;
  readonly crossedBoundaryLog10: number | null;
}

export function resolveSeamlessZoomScale(input: {
  readonly currentBand: SeamlessScaleBandId;
  readonly viewSpanKm: number;
  readonly hysteresisLog10?: number;
}): SeamlessZoomResolution {
  const {
    currentBand,
    viewSpanKm,
    hysteresisLog10 = SEAMLESS_HYSTERESIS_LOG10,
  } = input;

  if (
    typeof viewSpanKm !== 'number'
    || !Number.isFinite(viewSpanKm)
    || viewSpanKm <= 0
    || typeof hysteresisLog10 !== 'number'
    || !Number.isFinite(hysteresisLog10)
    || hysteresisLog10 < 0
  ) {
    return {
      nextBand: currentBand,
      changed: false,
      direction: 'hold',
      reason: 'invalid-span-fail-closed',
      viewSpanKm,
      log10Km: null,
      crossedBoundaryLog10: null,
    };
  }

  const log10Km = Math.log10(viewSpanKm);
  if (!Number.isFinite(log10Km)) {
    return {
      nextBand: currentBand,
      changed: false,
      direction: 'hold',
      reason: 'invalid-span-fail-closed',
      viewSpanKm,
      log10Km: null,
      crossedBoundaryLog10: null,
    };
  }

  let idx = ZOOMABLE_BAND_SPECS.findIndex((s) => s.id === currentBand);
  if (idx < 0) idx = 0;
  const current = ZOOMABLE_BAND_SPECS[idx]!;
  const upperThreshold = Number.isFinite(current.maxLog10Km) ? current.maxLog10Km + hysteresisLog10 : Infinity;
  const lowerThreshold = Number.isFinite(current.minLog10Km) ? current.minLog10Km - hysteresisLog10 : -Infinity;

  if (idx < ZOOMABLE_BAND_SPECS.length - 1 && log10Km > upperThreshold) {
    let targetIdx = idx;
    let crossed = current.maxLog10Km;
    while (targetIdx < ZOOMABLE_BAND_SPECS.length - 1) {
      const bound = ZOOMABLE_BAND_SPECS[targetIdx]!.maxLog10Km;
      if (Number.isFinite(bound) && log10Km > bound + hysteresisLog10) {
        crossed = bound;
        targetIdx += 1;
      } else {
        break;
      }
    }
    return {
      nextBand: ZOOMABLE_BAND_SPECS[targetIdx]!.id,
      changed: targetIdx !== idx,
      direction: 'out',
      reason: 'crossed-outward-threshold',
      viewSpanKm,
      log10Km,
      crossedBoundaryLog10: crossed,
    };
  }

  if (idx > 0 && log10Km < lowerThreshold) {
    let targetIdx = idx;
    let crossed = current.minLog10Km;
    while (targetIdx > 0) {
      const bound = ZOOMABLE_BAND_SPECS[targetIdx]!.minLog10Km;
      if (Number.isFinite(bound) && log10Km < bound - hysteresisLog10) {
        crossed = bound;
        targetIdx -= 1;
      } else {
        break;
      }
    }
    return {
      nextBand: ZOOMABLE_BAND_SPECS[targetIdx]!.id,
      changed: targetIdx !== idx,
      direction: 'in',
      reason: 'crossed-inward-threshold',
      viewSpanKm,
      log10Km,
      crossedBoundaryLog10: crossed,
    };
  }

  const outsideNominal = log10Km > current.maxLog10Km || log10Km < current.minLog10Km;
  return {
    nextBand: current.id,
    changed: false,
    direction: 'hold',
    reason: outsideNominal ? 'hysteresis-deadband-hold' : 'within-band-range',
    viewSpanKm,
    log10Km,
    crossedBoundaryLog10: null,
  };
}

// ── Predicates & Scale Conversions ──

export function isPersistentMapBand(band: SeamlessScaleBandId): boolean {
  return (
    band === 'L-0.5'
    || band === 'L-1'
    || band === 'L-1.5'
    || band === 'L-2'
    || band === 'L-2.5'
    || band === 'L-3'
  );
}

export function isDynamicOverlayBand(band: SeamlessScaleBandId): boolean {
  return band === 'L-1.5' || band === 'L-2' || band === 'L-2.5' || band === 'L-3';
}

export function isGlobeBand(band: SeamlessScaleBandId): boolean {
  return band === 'L0' || band === 'L0.5';
}

export function isCosmicOrbitBand(band: SeamlessScaleBandId): boolean {
  return band === 'L1' || band === 'L2' || band === 'L3' || band === 'L4';
}

export function bandToLegacyUnifiedScale(band: SeamlessScaleBandId): UnifiedScaleId {
  return SEAMLESS_BAND_SPEC_MAP[band].legacyScale;
}

export function bandToCosmicScale(band: SeamlessScaleBandId): CosmicScaleId {
  if (band === 'L1') return 'earth-moon';
  if (band === 'L2') return 'solar-system';
  if (band === 'L3') return 'milky-way';
  if (band === 'L4') return 'cosmos';
  return 'earth';
}

export function legacyUnifiedScaleToBand(scale: UnifiedScaleId): SeamlessScaleBandId {
  switch (scale) {
    case 'tokyo-street': return 'L-3';
    case 'tokyo-district': return 'L-2';
    case 'tokyo-city': return 'L-1';
    case 'earth': return 'L0';
    case 'earth-moon': return 'L1';
    case 'solar-system': return 'L2';
    case 'milky-way': return 'L3';
    case 'cosmos': return 'L4';
    default: return 'L0';
  }
}

function extractQueryString(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const qIdx = trimmed.indexOf('?');
  if (qIdx >= 0) {
    const afterQ = trimmed.slice(qIdx + 1);
    const hIdx = afterQ.indexOf('#');
    return hIdx >= 0 ? afterQ.slice(0, hIdx) : afterQ;
  }
  if (trimmed.includes('=')) {
    const hIdx = trimmed.indexOf('#');
    return hIdx >= 0 ? trimmed.slice(0, hIdx) : trimmed;
  }
  return '';
}

function normalizeSeamlessToken(raw: string | null | undefined): SeamlessScaleBandId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (!tok) return null;
  if (tok === 'l4' || tok === 'cosmos') return 'L4';
  if (tok === 'l3' || tok === 'milky-way' || tok === 'galaxy') return 'L3';
  if (tok === 'l2' || tok === 'solar-system' || tok === 'solar') return 'L2';
  if (tok === 'l1' || tok === 'earth-moon' || tok === 'moon') return 'L1';
  if (tok === 'l0.5' || tok === 'orbital-atmosphere' || tok === 'orbit' || tok === 'atmosphere') return 'L0.5';
  if (tok === 'l0' || tok === 'earth') return 'L0';
  if (tok === 'l-0.5' || tok === 'japan' || tok === 'archipelago' || tok === 'national') return 'L-0.5';
  if (tok === 'l-1' || tok === 'tokyo-city' || tok === 'city' || tok === 'corridors') return 'L-1';
  if (tok === 'l-1.5' || tok === 'central-tokyo' || tok === 'ward' || tok === 'wards' || tok === 'flow') return 'L-1.5';
  if (tok === 'l-2' || tok === 'tokyo-district' || tok === 'buildings' || tok === 'plateau') return 'L-2';
  if (tok === 'l-2.5' || tok === 'underground' || tok === 'block-underground' || tok === 'block' || tok === 'yaechika') return 'L-2.5';
  if (tok === 'l-3' || tok === 'tokyo-street' || tok === 'street' || tok === 'street-objects') return 'L-3';
  if (tok === 'l-4' || tok === 'graph' || tok === 'semantic') return 'L-4';
  return null;
}

export function parseSeamlessScaleParam(searchOrUrl = '', hash = ''): SeamlessScaleBandId {
  const direct = normalizeSeamlessToken(searchOrUrl);
  if (direct) return direct;
  const qs = extractQueryString(searchOrUrl);
  if (qs) {
    const fromQuery = normalizeSeamlessToken(new URLSearchParams(qs).get('scale'));
    if (fromQuery) return fromQuery;
  }
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeSeamlessToken(new URLSearchParams(hash.slice(qIdx + 1)).get('scale'));
      if (fromHash) return fromHash;
    }
  }
  return 'L0';
}

// ── Verified WGS84 Cartographic Backdrop Geometry (0 External Map Tiles) ──

export interface BackdropPolygon {
  readonly id: string;
  readonly label: string;
  readonly polygon: ReadonlyArray<readonly [number, number]>;
}

export interface BackdropPath {
  readonly id: string;
  readonly label: string;
  readonly path: ReadonlyArray<readonly [number, number]>;
}

export const JAPAN_ARCHIPELAGO_COASTLINE_POLYGONS: readonly BackdropPolygon[] = Object.freeze([
  Object.freeze({
    id: 'jp-honshu',
    label: 'Honshu',
    polygon: Object.freeze([
      [140.42, 41.28], [141.35, 41.45], [141.68, 40.58], [142.02, 39.68], [141.82, 38.95],
      [141.55, 38.32], [141.02, 38.18], [141.02, 37.38], [140.82, 36.68], [140.88, 35.72],
      [140.32, 35.12], [139.85, 35.02], [139.72, 35.38], [139.62, 35.22], [139.15, 35.18],
      [138.98, 34.62], [138.58, 34.88], [138.18, 34.62], [137.48, 34.66], [136.96, 34.68],
      [136.88, 35.02], [136.92, 34.26], [135.98, 33.48], [135.12, 34.18], [135.42, 34.68],
      [134.88, 34.65], [133.92, 34.52], [133.08, 34.36], [132.42, 34.28], [131.02, 33.95],
      [130.88, 34.35], [131.68, 34.72], [132.58, 35.32], [133.28, 35.58], [134.48, 35.62],
      [135.52, 35.65], [136.12, 35.78], [136.52, 36.62], [137.12, 37.42], [137.38, 36.75],
      [138.28, 37.12], [139.02, 37.92], [139.72, 38.75], [140.02, 39.78], [139.82, 40.52],
      [140.42, 41.28],
    ] as const),
  }),
  Object.freeze({
    id: 'jp-hokkaido',
    label: 'Hokkaido',
    polygon: Object.freeze([
      [140.25, 41.48], [141.12, 41.82], [141.88, 42.32], [143.25, 42.02], [144.45, 42.95],
      [145.65, 43.35], [145.12, 44.18], [143.65, 44.42], [142.32, 45.28], [141.68, 45.42],
      [141.62, 44.28], [141.15, 43.28], [140.35, 43.02], [139.85, 42.18], [140.25, 41.48],
    ] as const),
  }),
  Object.freeze({
    id: 'jp-shikoku',
    label: 'Shikoku',
    polygon: Object.freeze([
      [132.02, 33.32], [132.78, 33.85], [133.58, 34.08], [134.12, 34.35], [134.72, 34.12],
      [134.62, 33.65], [134.18, 33.25], [133.48, 33.48], [132.98, 32.75], [132.45, 32.98],
      [132.02, 33.32],
    ] as const),
  }),
  Object.freeze({
    id: 'jp-kyushu',
    label: 'Kyushu',
    polygon: Object.freeze([
      [130.92, 33.92], [131.65, 33.55], [131.92, 33.02], [131.58, 32.15], [131.02, 31.18],
      [130.58, 31.02], [130.18, 31.42], [130.38, 32.28], [129.88, 32.72], [129.62, 33.28],
      [130.18, 33.65], [130.92, 33.92],
    ] as const),
  }),
  Object.freeze({
    id: 'jp-okinawa',
    label: 'Okinawa',
    polygon: Object.freeze([
      [127.65, 26.08], [127.95, 26.18], [128.28, 26.75], [128.08, 26.86], [127.82, 26.48],
      [127.65, 26.08],
    ] as const),
  }),
]);

export const TOKYO_BAY_WATER_POLYGON: BackdropPolygon = Object.freeze({
  id: 'tokyo-bay-water',
  label: 'Tokyo Bay',
  polygon: Object.freeze([
    [139.752, 35.642], [139.782, 35.645], [139.835, 35.635], [139.915, 35.612],
    [139.99, 35.535], [139.95, 35.35], [139.78, 35.32], [139.67, 35.42],
    [139.71, 35.52], [139.752, 35.642],
  ] as const),
});

export const SUMIDA_NIHONBASHI_WATERWAYS: readonly BackdropPath[] = Object.freeze([
  Object.freeze({
    id: 'sumida-river',
    label: 'Sumida River',
    path: Object.freeze([
      [139.805, 35.728], [139.799, 35.711], [139.791, 35.696], [139.787, 35.682],
      [139.782, 35.669], [139.776, 35.656], [139.768, 35.642],
    ] as const),
  }),
  Object.freeze({
    id: 'nihonbashi-river',
    label: 'Nihonbashi River',
    path: Object.freeze([
      [139.749, 35.698], [139.762, 35.691], [139.770, 35.6845], [139.7745, 35.6838],
      [139.781, 35.680], [139.787, 35.682],
    ] as const),
  }),
  Object.freeze({
    id: 'kanda-river',
    label: 'Kanda River',
    path: Object.freeze([
      [139.745, 35.702], [139.760, 35.700], [139.774, 35.696], [139.791, 35.696],
    ] as const),
  }),
]);
