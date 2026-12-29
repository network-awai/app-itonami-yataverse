// AWAI-4755 + AWAI-4801: Hysteresis-guarded continuous zoom auto-scale transitions
// across L-3 Street <-> L-2 3D Buildings <-> L-1 City <-> L0 Earth <-> L1 Moon <-> L2 Solar <-> L3 Galaxy <-> L4 Cosmos.
// Pure module: zero node:* imports, zero DOM globals, zero external hosts.
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).
import {
  COSMIC_SCALES,
  parseCosmicScaleParam,
  type CosmicScaleId,
} from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';

export const DEFAULT_HYSTERESIS_LOG10 = 0.18 as const;

export const SUB_EARTH_VIEW_SCALES = Object.freeze([
  'tokyo-street',
  'tokyo-district',
  'tokyo-city',
] as const);
export type SubEarthViewScaleId = (typeof SUB_EARTH_VIEW_SCALES)[number];

export const UNIFIED_SCALES = Object.freeze([
  'tokyo-street',
  'tokyo-district',
  'tokyo-city',
  ...COSMIC_SCALES,
] as const);
export type UnifiedScaleId = (typeof UNIFIED_SCALES)[number];

export interface UnifiedScaleMeta {
  readonly scale: SubEarthViewScaleId;
  readonly level: -3 | -2 | -1;
  readonly token: 'L-3' | 'L-2' | 'L-1';
  readonly label: string;
  readonly shortLabel: string;
  readonly frameId: string;
  readonly parentScale: UnifiedScaleId;
  readonly childScale: SubEarthViewScaleId | null;
  readonly defaultZoom: number;
  readonly defaultPitch: number;
  readonly defaultBearing: number;
  readonly defaultCenter: { readonly lon: number; readonly lat: number };
}

export const SUB_EARTH_SCALE_FRAMES: Readonly<Record<SubEarthViewScaleId, UnifiedScaleMeta>> = Object.freeze({
  'tokyo-street': Object.freeze({
    scale: 'tokyo-street',
    level: -3,
    token: 'L-3',
    label: 'L-3 Street',
    shortLabel: 'Street',
    frameId: 'WGS84-TOKYO-STREET',
    parentScale: 'tokyo-district',
    childScale: null,
    defaultZoom: 16.25,
    defaultPitch: 58,
    defaultBearing: -24,
    defaultCenter: Object.freeze({ lon: 139.7668, lat: 35.6805 }),
  }),
  'tokyo-district': Object.freeze({
    scale: 'tokyo-district',
    level: -2,
    token: 'L-2',
    label: 'L-2 3D Bldgs',
    shortLabel: '3D Bldgs',
    frameId: 'PLATEAU-LOD2-TOKYO',
    parentScale: 'tokyo-city',
    childScale: 'tokyo-street',
    defaultZoom: 15.1,
    defaultPitch: 49,
    defaultBearing: -18,
    defaultCenter: Object.freeze({ lon: 139.7660, lat: 35.6814 }),
  }),
  'tokyo-city': Object.freeze({
    scale: 'tokyo-city',
    level: -1,
    token: 'L-1',
    label: 'L-1 City',
    shortLabel: 'City',
    frameId: 'WGS84-TOKYO-CITY',
    parentScale: 'earth',
    childScale: 'tokyo-district',
    defaultZoom: 14.35,
    defaultPitch: 34,
    defaultBearing: -12,
    defaultCenter: Object.freeze({ lon: 139.7662, lat: 35.6812 }),
  }),
});

export function isSubEarthViewScale(scale: UnifiedScaleId): scale is SubEarthViewScaleId {
  return scale === 'tokyo-street' || scale === 'tokyo-district' || scale === 'tokyo-city';
}

export function subEarthViewScaleToToken(scale: SubEarthViewScaleId): 'L-1' | 'L-2' | 'L-3' {
  return SUB_EARTH_SCALE_FRAMES[scale].token;
}

export interface ContinuousScaleThreshold {
  readonly scale: UnifiedScaleId;
  readonly minLog10Km: number;
  readonly maxLog10Km: number;
  readonly nominalLog10Km: number;
  readonly entryFromInnerLog10Km: number;
  readonly entryFromOuterLog10Km: number;
}

// Preserved 5-scale Phase 3 table (kept verbatim for backwards compatibility).
export const DEFAULT_CONTINUOUS_SCALE_THRESHOLDS: readonly ContinuousScaleThreshold[] = Object.freeze([
  Object.freeze({
    scale: 'earth',
    minLog10Km: -Infinity,
    maxLog10Km: 4.6,
    nominalLog10Km: 4.1,
    entryFromInnerLog10Km: 4.1,
    entryFromOuterLog10Km: 4.2,
  }),
  Object.freeze({
    scale: 'earth-moon',
    minLog10Km: 4.6,
    maxLog10Km: 6.8,
    nominalLog10Km: 5.85,
    entryFromInnerLog10Km: 5.2,
    entryFromOuterLog10Km: 6.2,
  }),
  Object.freeze({
    scale: 'solar-system',
    minLog10Km: 6.8,
    maxLog10Km: 12.6,
    nominalLog10Km: 9.8,
    entryFromInnerLog10Km: 7.8,
    entryFromOuterLog10Km: 11.4,
  }),
  Object.freeze({
    scale: 'milky-way',
    minLog10Km: 12.6,
    maxLog10Km: 18.6,
    nominalLog10Km: 17.8,
    entryFromInnerLog10Km: 13.8,
    entryFromOuterLog10Km: 17.9,
  }),
  Object.freeze({
    scale: 'cosmos',
    minLog10Km: 18.6,
    maxLog10Km: Infinity,
    nominalLog10Km: 21.8,
    entryFromInnerLog10Km: 19.6,
    entryFromOuterLog10Km: 21.8,
  }),
] as const);

// Unified 8-level continuous zoom thresholds (L-3..L4) with hysteresis deadband.
export const UNIFIED_CONTINUOUS_SCALE_THRESHOLDS: readonly ContinuousScaleThreshold[] = Object.freeze([
  Object.freeze({
    scale: 'tokyo-street',
    minLog10Km: -Infinity,
    maxLog10Km: -0.82,
    nominalLog10Km: -1.05,
    entryFromInnerLog10Km: -1.05,
    entryFromOuterLog10Km: -0.95,
  }),
  Object.freeze({
    scale: 'tokyo-district',
    minLog10Km: -0.82,
    maxLog10Km: 0.3,
    nominalLog10Km: -0.08,
    entryFromInnerLog10Km: -0.45,
    entryFromOuterLog10Km: 0.08,
  }),
  Object.freeze({
    scale: 'tokyo-city',
    minLog10Km: 0.3,
    maxLog10Km: 2.3,
    nominalLog10Km: 1.08,
    entryFromInnerLog10Km: 0.65,
    entryFromOuterLog10Km: 1.65,
  }),
  Object.freeze({
    scale: 'earth',
    minLog10Km: 2.3,
    maxLog10Km: 4.6,
    nominalLog10Km: 4.1,
    entryFromInnerLog10Km: 3.1,
    entryFromOuterLog10Km: 4.2,
  }),
  Object.freeze({
    scale: 'earth-moon',
    minLog10Km: 4.6,
    maxLog10Km: 6.8,
    nominalLog10Km: 5.85,
    entryFromInnerLog10Km: 5.2,
    entryFromOuterLog10Km: 6.2,
  }),
  Object.freeze({
    scale: 'solar-system',
    minLog10Km: 6.8,
    maxLog10Km: 12.6,
    nominalLog10Km: 9.8,
    entryFromInnerLog10Km: 7.8,
    entryFromOuterLog10Km: 11.4,
  }),
  Object.freeze({
    scale: 'milky-way',
    minLog10Km: 12.6,
    maxLog10Km: 18.6,
    nominalLog10Km: 17.8,
    entryFromInnerLog10Km: 13.8,
    entryFromOuterLog10Km: 17.9,
  }),
  Object.freeze({
    scale: 'cosmos',
    minLog10Km: 18.6,
    maxLog10Km: Infinity,
    nominalLog10Km: 21.8,
    entryFromInnerLog10Km: 19.6,
    entryFromOuterLog10Km: 21.8,
  }),
] as const);

export type ContinuousZoomDirection = 'in' | 'out' | 'hold';

export type ContinuousZoomReason =
  | 'invalid-span-fail-closed'
  | 'within-scale-range'
  | 'hysteresis-deadband-hold'
  | 'crossed-outward-threshold'
  | 'crossed-inward-threshold';

export interface ContinuousZoomResolution {
  readonly nextScale: UnifiedScaleId;
  readonly changed: boolean;
  readonly direction: ContinuousZoomDirection;
  readonly reason: ContinuousZoomReason;
  readonly viewSpanKm: number;
  readonly log10Km: number | null;
  readonly crossedBoundaryLog10: number | null;
}

export interface ResolveContinuousZoomInput {
  readonly currentScale: UnifiedScaleId;
  readonly viewSpanKm: number;
  readonly hysteresisLog10?: number;
  readonly thresholds?: readonly ContinuousScaleThreshold[];
}

export function resolveContinuousZoomScale(input: ResolveContinuousZoomInput): ContinuousZoomResolution {
  const {
    currentScale,
    viewSpanKm,
    hysteresisLog10 = DEFAULT_HYSTERESIS_LOG10,
    thresholds = UNIFIED_CONTINUOUS_SCALE_THRESHOLDS,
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
      nextScale: currentScale,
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
      nextScale: currentScale,
      changed: false,
      direction: 'hold',
      reason: 'invalid-span-fail-closed',
      viewSpanKm,
      log10Km: null,
      crossedBoundaryLog10: null,
    };
  }

  let idx = thresholds.findIndex((t) => t.scale === currentScale);
  if (idx < 0) {
    idx = UNIFIED_SCALES.indexOf(currentScale);
    if (idx < 0 || idx >= thresholds.length) {
      idx = thresholds.findIndex((t) => t.scale === 'earth');
      if (idx < 0) idx = 0;
    }
  }

  const current = thresholds[idx]!;
  const upperThreshold = Number.isFinite(current.maxLog10Km) ? current.maxLog10Km + hysteresisLog10 : Infinity;
  const lowerThreshold = Number.isFinite(current.minLog10Km) ? current.minLog10Km - hysteresisLog10 : -Infinity;

  // Outward jump (supports single-step and multi-scale leaps).
  if (idx < thresholds.length - 1 && log10Km > upperThreshold) {
    let targetIdx = idx;
    let lastCrossed = current.maxLog10Km;
    while (targetIdx < thresholds.length - 1) {
      const bound = thresholds[targetIdx]!.maxLog10Km;
      if (Number.isFinite(bound) && log10Km > bound + hysteresisLog10) {
        lastCrossed = bound;
        targetIdx += 1;
      } else {
        break;
      }
    }
    return {
      nextScale: thresholds[targetIdx]!.scale,
      changed: targetIdx !== idx,
      direction: 'out',
      reason: 'crossed-outward-threshold',
      viewSpanKm,
      log10Km,
      crossedBoundaryLog10: lastCrossed,
    };
  }

  // Inward jump (supports single-step and multi-scale leaps).
  if (idx > 0 && log10Km < lowerThreshold) {
    let targetIdx = idx;
    let lastCrossed = current.minLog10Km;
    while (targetIdx > 0) {
      const bound = thresholds[targetIdx]!.minLog10Km;
      if (Number.isFinite(bound) && log10Km < bound - hysteresisLog10) {
        lastCrossed = bound;
        targetIdx -= 1;
      } else {
        break;
      }
    }
    return {
      nextScale: thresholds[targetIdx]!.scale,
      changed: targetIdx !== idx,
      direction: 'in',
      reason: 'crossed-inward-threshold',
      viewSpanKm,
      log10Km,
      crossedBoundaryLog10: lastCrossed,
    };
  }

  const outsideNominal = log10Km > current.maxLog10Km || log10Km < current.minLog10Km;
  return {
    nextScale: current.scale,
    changed: false,
    direction: 'hold',
    reason: outsideNominal ? 'hysteresis-deadband-hold' : 'within-scale-range',
    viewSpanKm,
    log10Km,
    crossedBoundaryLog10: null,
  };
}

export function estimateViewSpanKmFromGlobeZoom(zoom: number, viewportMinPx = 858): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) return NaN;
  const safeEdge = typeof viewportMinPx === 'number' && Number.isFinite(viewportMinPx)
    ? Math.max(200, viewportMinPx)
    : 858;
  return (52_000 * (858 / safeEdge)) / Math.pow(2, zoom);
}

export function estimateViewSpanKmFromSubEarthZoom(zoom: number): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) return NaN;
  return Math.pow(10, 0.9 - 1.15 * (zoom - 14.35));
}

export function estimateViewSpanKmFromOrbitZoom(
  scale: Exclude<CosmicScaleId, 'earth'>,
  zoom: number,
  fitZoom: number,
): number {
  if (
    typeof zoom !== 'number'
    || !Number.isFinite(zoom)
    || typeof fitZoom !== 'number'
    || !Number.isFinite(fitZoom)
  ) {
    return NaN;
  }
  const threshold = DEFAULT_CONTINUOUS_SCALE_THRESHOLDS.find((t) => t.scale === scale);
  if (!threshold) return NaN;
  const slope = scale === 'earth-moon' ? 0.55 : 1.45;
  const deltaZoom = zoom - fitZoom;
  return Math.pow(10, threshold.nominalLog10Km - deltaZoom * slope);
}

export function computeEntryGlobeZoom(direction: 'in' | 'out'): number {
  // Stepping inward into L0 lands safely below the L0->L1 upper threshold (4.6 + 0.18 = 4.78)
  // and even below 4.6 - 0.18 = 4.42; stepping outward from L-1 lands safely above 2.3 + 0.18.
  return direction === 'in' ? 0.95 : 1.85;
}

export function computeEntrySubEarthZoom(scale: SubEarthViewScaleId, direction: 'in' | 'out'): number {
  if (scale === 'tokyo-city') return direction === 'in' ? 13.8 : 14.4;
  if (scale === 'tokyo-district') return direction === 'in' ? 15.05 : 15.45;
  return 16.25;
}

export function computeEntryOrbitZoomOffset(
  scale: Exclude<CosmicScaleId, 'earth'>,
  direction: 'in' | 'out',
): number {
  void scale;
  // Entering from an inner scale starts slightly zoomed in; entering from an outer scale starts slightly zoomed out.
  return direction === 'out' ? 0.35 : -0.35;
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

function normalizeSubEarthScaleViewToken(raw: string | null | undefined): SubEarthViewScaleId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'l-1' || tok === 'tokyo-city' || tok === 'city' || tok === 'corridors') return 'tokyo-city';
  if (tok === 'l-2' || tok === 'tokyo-district' || tok === 'buildings' || tok === 'plateau') return 'tokyo-district';
  if (tok === 'l-3' || tok === 'tokyo-street' || tok === 'street' || tok === 'street-objects') return 'tokyo-street';
  return null;
}

export function parseUnifiedScaleParam(searchOrUrl = '', hash = ''): UnifiedScaleId {
  const direct = normalizeSubEarthScaleViewToken(searchOrUrl);
  if (direct) return direct;
  const qs = extractQueryString(searchOrUrl);
  if (qs) {
    const fromQuery = normalizeSubEarthScaleViewToken(new URLSearchParams(qs).get('scale'));
    if (fromQuery) return fromQuery;
  }
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeSubEarthScaleViewToken(new URLSearchParams(hash.slice(qIdx + 1)).get('scale'));
      if (fromHash) return fromHash;
    }
  }
  return parseCosmicScaleParam(searchOrUrl, hash);
}

const SUB_EARTH_FOCUS_RID_RE = /^ri\.ontology\.yataverse\.sub-earth\.[a-z0-9][a-z0-9-]{0,95}$/;

export function parseSubEarthFocusParam(searchOrUrl = '', hash = ''): string | null {
  const check = (raw: string | null): string | null => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return SUB_EARTH_FOCUS_RID_RE.test(trimmed) ? trimmed : null;
  };
  const fromSearch = check(new URLSearchParams(extractQueryString(searchOrUrl)).get('focus'));
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = check(new URLSearchParams(hash.slice(qIdx + 1)).get('focus'));
      if (fromHash) return fromHash;
    }
  }
  return null;
}

function parseAutoZoomToken(raw: string | null | undefined): boolean | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === '0' || tok === 'false' || tok === 'off') return false;
  if (tok === '1' || tok === 'true' || tok === 'on') return true;
  return null;
}

export function parseAutoZoomParam(searchOrUrl = '', hash = ''): boolean {
  const fromSearch = parseAutoZoomToken(new URLSearchParams(extractQueryString(searchOrUrl)).get('autoZoom'));
  if (fromSearch !== null) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = parseAutoZoomToken(new URLSearchParams(hash.slice(qIdx + 1)).get('autoZoom'));
      if (fromHash !== null) return fromHash;
    }
  }
  return true;
}
