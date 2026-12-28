// AWAI-4749: Pure hierarchical cosmic reference frame, analytical ephemeris, and
// scale-gated lazy LOD engine (L0 Earth → L4 Cosmos).
// Zero node:* imports, zero DOM globals, zero external network APIs.
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).

export const COSMIC_SCALES = [
  'earth',
  'earth-moon',
  'solar-system',
  'milky-way',
  'cosmos',
] as const;

export type CosmicScaleId = (typeof COSMIC_SCALES)[number];

export type EpistemicStatus =
  | 'observed-catalog'
  | 'analytical-kepler'
  | 'model-derived';

export const MS_PER_DAY = 86_400_000;
export const MS_PER_JULIAN_YEAR = 365.25 * MS_PER_DAY;
export const MS_PER_MYR = 1_000_000 * MS_PER_JULIAN_YEAR;
export const MS_PER_GYR = 1_000_000_000 * MS_PER_JULIAN_YEAR;
export const J2000_EPOCH_MS = 946_728_000_000; // 2000-01-01T12:00:00.000Z
export const MAX_JS_DATE_MS = 8_640_000_000_000_000;
export const BASE_COSMIC_AGE_GYR = 13.787; // Planck 2018 baseline

export const TERMINATOR_QUANTIZATION_MS = 60_000;
const TERMINATOR_CACHE_MAX_ENTRIES = 16;

export const COSMIC_SCALE_MODULES: Readonly<Record<CosmicScaleId, readonly string[]>> = Object.freeze({
  earth: Object.freeze(['earth-gmst', 'earth-subsolar-terminator', 'earth-sublunar-phase']),
  'earth-moon': Object.freeze(['eci-earth-axial', 'eci-moon-elp2000', 'eci-orbital-shells']),
  'solar-system': Object.freeze(['ssb-kepler-8planets', 'ssb-ecliptic-orbits', 'ssb-earth-season']),
  'milky-way': Object.freeze(['gal-sgr-a', 'gal-solar-orbit-225myr', 'gal-spiral-arms-cached']),
  cosmos: Object.freeze(['cosmos-local-group', 'cosmos-laniakea-nodes', 'cosmos-cmb-dipole']),
});

export interface CosmicReferenceFrame {
  readonly frameId: string;
  readonly scale: CosmicScaleId;
  readonly level: 0 | 1 | 2 | 3 | 4;
  readonly label: string;
  readonly shortLabel: string;
  readonly parentFrameId: string | null;
  readonly parentScale: CosmicScaleId | null;
  readonly childScale: CosmicScaleId | null;
  readonly unit: string;
  readonly typicalSpan: string;
  readonly epistemicStatus: EpistemicStatus;
  readonly defaultPlaybackRateSecPerSec: number;
  readonly sliderHalfSpanMs: number;
  readonly quantizedStepMs: number;
}

export const COSMIC_REFERENCE_FRAMES: Readonly<Record<CosmicScaleId, CosmicReferenceFrame>> = Object.freeze({
  earth: Object.freeze({
    frameId: 'ITRF-WGS84',
    scale: 'earth',
    level: 0,
    label: 'L0 Earth',
    shortLabel: 'Earth',
    parentFrameId: 'GCRS-ECI',
    parentScale: 'earth-moon',
    childScale: null,
    unit: 'deg / km',
    typicalSpan: '12,742 km',
    epistemicStatus: 'analytical-kepler',
    defaultPlaybackRateSecPerSec: 3_600,
    sliderHalfSpanMs: 180 * MS_PER_DAY,
    quantizedStepMs: TERMINATOR_QUANTIZATION_MS,
  }),
  'earth-moon': Object.freeze({
    frameId: 'GCRS-ECI',
    scale: 'earth-moon',
    level: 1,
    label: 'L1 Moon',
    shortLabel: 'Moon',
    parentFrameId: 'SSB-ECLIPTIC-J2000',
    parentScale: 'solar-system',
    childScale: 'earth',
    unit: 'km',
    typicalSpan: '384,400 km',
    epistemicStatus: 'analytical-kepler',
    defaultPlaybackRateSecPerSec: 86_400,
    sliderHalfSpanMs: 180 * MS_PER_DAY,
    quantizedStepMs: TERMINATOR_QUANTIZATION_MS,
  }),
  'solar-system': Object.freeze({
    frameId: 'SSB-ECLIPTIC-J2000',
    scale: 'solar-system',
    level: 2,
    label: 'L2 Solar',
    shortLabel: 'Solar',
    parentFrameId: 'GALACTOCENTRIC-KPC',
    parentScale: 'milky-way',
    childScale: 'earth-moon',
    unit: 'AU',
    typicalSpan: '60 AU',
    epistemicStatus: 'analytical-kepler',
    defaultPlaybackRateSecPerSec: 2_592_000, // 30 d/s
    sliderHalfSpanMs: 10 * MS_PER_JULIAN_YEAR,
    quantizedStepMs: 3_600_000,
  }),
  'milky-way': Object.freeze({
    frameId: 'GALACTOCENTRIC-KPC',
    scale: 'milky-way',
    level: 3,
    label: 'L3 Galaxy',
    shortLabel: 'Galaxy',
    parentFrameId: 'LOCAL-GROUP-MPC',
    parentScale: 'cosmos',
    childScale: 'solar-system',
    unit: 'kpc / Myr',
    typicalSpan: '32 kpc',
    epistemicStatus: 'model-derived',
    defaultPlaybackRateSecPerSec: 3.15576e13, // 1 Myr/s
    sliderHalfSpanMs: 250 * MS_PER_MYR,
    quantizedStepMs: 0,
  }),
  cosmos: Object.freeze({
    frameId: 'LOCAL-GROUP-MPC',
    scale: 'cosmos',
    level: 4,
    label: 'L4 Cosmos',
    shortLabel: 'Cosmos',
    parentFrameId: null,
    parentScale: null,
    childScale: 'milky-way',
    unit: 'Mpc / Gyr',
    typicalSpan: '400 Mpc',
    epistemicStatus: 'model-derived',
    defaultPlaybackRateSecPerSec: 3.15576e15, // 100 Myr/s
    sliderHalfSpanMs: 5 * MS_PER_GYR,
    quantizedStepMs: 0,
  }),
});

// ---- Pure math helpers ----

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function wrapDeg360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function wrapDeg180(deg: number): number {
  const w = wrapDeg360(deg + 180);
  return w - 180;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sinDeg(deg: number): number {
  return Math.sin(deg * DEG_TO_RAD);
}

function cosDeg(deg: number): number {
  return Math.cos(deg * DEG_TO_RAD);
}

function round(v: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

function nowPerfMs(): number {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

// ---- Time & scale helpers ----

export function epochMsToJulianDate(epochMs: number): number {
  return epochMs / MS_PER_DAY + 2_440_587.5;
}

export function julianCenturiesJ2000(jd: number): number {
  return (jd - 2_451_545.0) / 36_525.0;
}

export function computeGmstDegrees(jd: number): number {
  const d = jd - 2_451_545.0;
  const T = d / 36_525.0;
  if (Math.abs(T) > 1000) {
    // Omit secular quadratic/cubic terms at deep Myr/Gyr epochs to keep values bounded & finite.
    return wrapDeg360(280.46061837 + 360.98564736629 * (d % 360));
  }
  const theta =
    280.46061837
    + 360.98564736629 * d
    + 0.000387933 * T * T
    - (T * T * T) / 38_710_000.0;
  return wrapDeg360(theta);
}

function formatIsoMinute(epochMs: number): string {
  const d = new Date(epochMs);
  const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}Z`;
}

export function formatCosmicTime(epochMs: number, scale: CosmicScaleId): string {
  if (!Number.isFinite(epochMs)) return 'unmeasured';
  const jd = epochMsToJulianDate(epochMs);
  if (scale === 'milky-way') {
    const deltaMyr = (epochMs - J2000_EPOCH_MS) / MS_PER_MYR;
    const galYr = deltaMyr / 225;
    const sign = deltaMyr >= 0 ? '+' : '';
    const galSign = galYr >= 0 ? '+' : '';
    return `t = ${sign}${deltaMyr.toFixed(1)} Myr (${galSign}${galYr.toFixed(2)} Gal.yr)`;
  }
  if (scale === 'cosmos') {
    const deltaGyr = (epochMs - J2000_EPOCH_MS) / MS_PER_GYR;
    const ageGyr = BASE_COSMIC_AGE_GYR + deltaGyr;
    const sign = deltaGyr >= 0 ? '+' : '';
    return `Age ${ageGyr.toFixed(3)} Gyr (${sign}${deltaGyr.toFixed(3)} Gyr)`;
  }
  if (Math.abs(epochMs) <= MAX_JS_DATE_MS) {
    return `${formatIsoMinute(epochMs)} · JD ${jd.toFixed(2)}`;
  }
  const deltaMyr = (epochMs - J2000_EPOCH_MS) / MS_PER_MYR;
  const sign = deltaMyr >= 0 ? '+' : '';
  return `J2000 ${sign}${deltaMyr.toFixed(2)} Myr · JD ${jd.toFixed(0)}`;
}

export function isCosmicScaleId(value: unknown): value is CosmicScaleId {
  return typeof value === 'string' && (COSMIC_SCALES as readonly string[]).includes(value);
}

export function shouldComputeScale(
  activeScale: CosmicScaleId,
  targetScale: CosmicScaleId,
): boolean {
  return activeScale === targetScale;
}

function normalizeScaleToken(raw: string | null | undefined): CosmicScaleId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'earth' || tok === 'l0' || tok === 'itrf-wgs84') return 'earth';
  if (tok === 'earth-moon' || tok === 'moon' || tok === 'l1' || tok === 'gcrs-eci') return 'earth-moon';
  if (tok === 'solar-system' || tok === 'solar' || tok === 'l2' || tok === 'ssb-ecliptic-j2000') return 'solar-system';
  if (tok === 'milky-way' || tok === 'galaxy' || tok === 'l3' || tok === 'galactocentric-kpc') return 'milky-way';
  if (tok === 'cosmos' || tok === 'universe' || tok === 'local-group' || tok === 'l4') return 'cosmos';
  return null;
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

export function parseCosmicScaleParam(input?: string | null, hash = ''): CosmicScaleId {
  if (typeof input === 'string' && input.trim().length > 0) {
    const direct = normalizeScaleToken(input);
    if (direct) return direct;
    const qs = extractQueryString(input);
    if (qs) {
      const fromQuery = normalizeScaleToken(new URLSearchParams(qs).get('scale'));
      if (fromQuery) return fromQuery;
    }
  }
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeScaleToken(new URLSearchParams(hash.slice(qIdx + 1)).get('scale'));
      if (fromHash) return fromHash;
    }
  }
  return 'earth';
}

export function parseStrictCosmicTime(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseCosmicTimeParam(
  input?: string | null,
  fallbackMs = J2000_EPOCH_MS,
  hash = '',
): number {
  if (typeof input === 'string' && input.trim().length > 0) {
    const direct = parseStrictCosmicTime(input);
    if (direct !== null) return direct;
    const qs = extractQueryString(input);
    if (qs) {
      const rawT = new URLSearchParams(qs).get('t');
      if (rawT) {
        const parsed = parseStrictCosmicTime(rawT);
        if (parsed !== null) return parsed;
      }
    }
  }
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const rawT = new URLSearchParams(hash.slice(qIdx + 1)).get('t');
      if (rawT) {
        const parsed = parseStrictCosmicTime(rawT);
        if (parsed !== null) return parsed;
      }
    }
  }
  return fallbackMs;
}

// ---- Private shared scalar astronomy helpers (never invoke another scale evaluator!) ----

interface SolarEquatorial {
  readonly eclipticLonDeg: number;
  readonly obliquityDeg: number;
  readonly raDeg: number;
  readonly decDeg: number;
  readonly unitEci: [number, number, number];
}

function computeSolarEquatorial(jd: number): SolarEquatorial {
  const n = jd - 2_451_545.0;
  const nClamped = clamp(n, -36_525 * 50, 36_525 * 50);
  const meanLon = wrapDeg360(280.460 + 0.9856474 * n);
  const meanAnom = wrapDeg360(357.528 + 0.9856003 * n);
  const eclipticLonDeg = wrapDeg360(
    meanLon + 1.915 * sinDeg(meanAnom) + 0.020 * sinDeg(2 * meanAnom),
  );
  const obliquityDeg = 23.4393 - 0.0000004 * nClamped;
  const cosL = cosDeg(eclipticLonDeg);
  const sinL = sinDeg(eclipticLonDeg);
  const cosE = cosDeg(obliquityDeg);
  const sinE = sinDeg(obliquityDeg);
  const raDeg = wrapDeg360(Math.atan2(cosE * sinL, cosL) * RAD_TO_DEG);
  const decDeg = Math.asin(clamp(sinE * sinL, -1, 1)) * RAD_TO_DEG;
  return {
    eclipticLonDeg,
    obliquityDeg,
    raDeg,
    decDeg,
    unitEci: [cosL, cosE * sinL, sinE * sinL],
  };
}

interface LunarScalarState {
  readonly eclipticLonDeg: number;
  readonly eclipticLatDeg: number;
  readonly distanceKm: number;
  readonly raDeg: number;
  readonly decDeg: number;
  readonly positionEciKm: [number, number, number];
  readonly phase: number;
  readonly phaseLabel: string;
  readonly illuminationPct: number;
  readonly lunarAgeDays: number;
  readonly tidalAlignmentIndex: number;
}

function lunarPhaseLabel(phase: number): string {
  if (phase < 0.0625 || phase >= 0.9375) return 'New Moon';
  if (phase < 0.1875) return 'Waxing Crescent';
  if (phase < 0.3125) return 'First Quarter';
  if (phase < 0.4375) return 'Waxing Gibbous';
  if (phase < 0.5625) return 'Full Moon';
  if (phase < 0.6875) return 'Waning Gibbous';
  if (phase < 0.8125) return 'Last Quarter';
  return 'Waning Crescent';
}

function computeLunarScalar(jd: number, sun: SolarEquatorial): LunarScalarState {
  const T = julianCenturiesJ2000(jd);
  const Lp = wrapDeg360(218.316 + 481_267.881 * T);
  const Mp = wrapDeg360(134.963 + 477_198.868 * T);
  const F = wrapDeg360(93.272 + 483_202.018 * T);
  const D = wrapDeg360(297.850 + 445_267.111 * T);
  const M = wrapDeg360(357.529 + 35_999.050 * T);

  const eclipticLonDeg = wrapDeg360(
    Lp
    + 6.289 * sinDeg(Mp)
    - 1.274 * sinDeg(Mp - 2 * D)
    + 0.658 * sinDeg(2 * D)
    + 0.214 * sinDeg(2 * Mp)
    - 0.186 * sinDeg(M)
    - 0.114 * sinDeg(2 * F),
  );
  const eclipticLatDeg =
    5.128 * sinDeg(F)
    + 0.281 * sinDeg(Mp + F)
    + 0.278 * sinDeg(Mp - F)
    + 0.173 * sinDeg(2 * D - F);
  const distanceKm =
    385_001
    - 20_905 * cosDeg(Mp)
    - 3_699 * cosDeg(2 * D - Mp)
    - 2_956 * cosDeg(2 * D)
    - 570 * cosDeg(2 * Mp);

  const cosB = cosDeg(eclipticLatDeg);
  const xEcl = distanceKm * cosB * cosDeg(eclipticLonDeg);
  const yEcl = distanceKm * cosB * sinDeg(eclipticLonDeg);
  const zEcl = distanceKm * sinDeg(eclipticLatDeg);
  const cosE = cosDeg(sun.obliquityDeg);
  const sinE = sinDeg(sun.obliquityDeg);
  const xEq = xEcl;
  const yEq = yEcl * cosE - zEcl * sinE;
  const zEq = yEcl * sinE + zEcl * cosE;
  const raDeg = wrapDeg360(Math.atan2(yEq, xEq) * RAD_TO_DEG);
  const decDeg = Math.asin(clamp(zEq / distanceKm, -1, 1)) * RAD_TO_DEG;

  const elongationDeg = wrapDeg360(eclipticLonDeg - sun.eclipticLonDeg);
  const phase = elongationDeg / 360;
  const illuminationPct = round(((1 - cosDeg(elongationDeg)) / 2) * 100, 1);
  const lunarAgeDays = round(phase * 29.530588853, 2);
  const tidalAlignmentIndex = round(Math.abs(cosDeg(elongationDeg)), 3);

  return {
    eclipticLonDeg: round(eclipticLonDeg, 3),
    eclipticLatDeg: round(eclipticLatDeg, 3),
    distanceKm: round(distanceKm, 1),
    raDeg: round(raDeg, 3),
    decDeg: round(decDeg, 3),
    positionEciKm: [round(xEq, 1), round(yEq, 1), round(zEq, 1)],
    phase: round(phase, 4),
    phaseLabel: lunarPhaseLabel(phase),
    illuminationPct,
    lunarAgeDays,
    tidalAlignmentIndex,
  };
}

// ---- Lazy / quantized internal caches ----

interface TerminatorGeometryCache {
  readonly nightHemispherePolygon: {
    readonly type: 'Feature';
    readonly properties: {
      readonly role: 'night-hemisphere';
      readonly bucket: number;
      readonly epistemicStatus: 'analytical-kepler';
    };
    readonly geometry: {
      readonly type: 'Polygon';
      readonly coordinates: [Array<[number, number]>];
    };
  };
  readonly nightHemispherePatches: ReadonlyArray<{ readonly polygon: ReadonlyArray<[number, number]> }>;
  readonly terminatorLine: ReadonlyArray<[number, number]>;
}

const terminatorCache = new Map<number, TerminatorGeometryCache>();

export interface MilkyWaySpiralArm {
  readonly id: string;
  readonly name: string;
  readonly epistemicStatus: 'model-derived';
  readonly pointsKpc: ReadonlyArray<[number, number, number]>;
}

let cachedMilkyWayArms: ReadonlyArray<MilkyWaySpiralArm> | null = null;

export function clearCosmicEphemerisCaches(): void {
  terminatorCache.clear();
  cachedMilkyWayArms = null;
}

function terminatorLatAtLon(lonDeg: number, subsolarLonDeg: number, subsolarLatDeg: number): number {
  const safeSubLat =
    Math.abs(subsolarLatDeg) < 0.05
      ? (subsolarLatDeg < 0 ? -0.05 : 0.05)
      : subsolarLatDeg;
  const tanSub = Math.tan(safeSubLat * DEG_TO_RAD);
  const latRad = Math.atan(-cosDeg(lonDeg - subsolarLonDeg) / tanSub);
  return clamp(round(latRad * RAD_TO_DEG, 3), -89.5, 89.5);
}

function getOrBuildTerminatorGeometry(
  bucket: number,
  subsolarLonDeg: number,
  subsolarLatDeg: number,
): { geom: TerminatorGeometryCache; cacheHit: boolean } {
  const cached = terminatorCache.get(bucket);
  if (cached) {
    // Refresh insertion order (LRU).
    terminatorCache.delete(bucket);
    terminatorCache.set(bucket, cached);
    return { geom: cached, cacheHit: true };
  }

  const darkPoleLat = subsolarLatDeg >= 0 ? -89.5 : 89.5;
  const terminatorLine: Array<[number, number]> = [];
  for (let lon = -180; lon <= 180; lon += 2) {
    terminatorLine.push([lon, terminatorLatAtLon(lon, subsolarLonDeg, subsolarLatDeg)]);
  }

  const outerRing: Array<[number, number]> = [...terminatorLine];
  outerRing.push([180, darkPoleLat]);
  outerRing.push([0, darkPoleLat]);
  outerRing.push([-180, darkPoleLat]);
  outerRing.push(terminatorLine[0]!);

  // Split into small spherical quads (10° lon × ≤12° lat) so deck.gl _GlobeView
  // hugs the curved sphere with zero chord clipping or polar earcut artifacts.
  const patches: Array<{ polygon: ReadonlyArray<[number, number]> }> = [];
  const lonStep = 10;
  const maxLatStep = 12;
  for (let lon0 = -180; lon0 < 180; lon0 += lonStep) {
    const lon1 = lon0 + lonStep;
    const t0 = terminatorLatAtLon(lon0, subsolarLonDeg, subsolarLatDeg);
    const t1 = terminatorLatAtLon(lon1, subsolarLonDeg, subsolarLatDeg);
    const latEdge = darkPoleLat > 0 ? Math.max(t0, t1) : Math.min(t0, t1);
    const firstBandEnd =
      darkPoleLat > 0
        ? Math.min(darkPoleLat, Math.ceil((latEdge + 0.01) / maxLatStep) * maxLatStep)
        : Math.max(darkPoleLat, Math.floor((latEdge - 0.01) / maxLatStep) * maxLatStep);

    // Terminator cap strip connecting [lon0..lon1] terminator curve cleanly to first latitude parallel
    if (Math.abs(firstBandEnd - t0) > 0.05 || Math.abs(firstBandEnd - t1) > 0.05) {
      if (darkPoleLat > 0) {
        const cap: Array<[number, number]> = [];
        for (let lon = lon0; lon <= lon1; lon += 2) {
          cap.push([lon, terminatorLatAtLon(lon, subsolarLonDeg, subsolarLatDeg)]);
        }
        cap.push([lon1, firstBandEnd]);
        cap.push([lon0, firstBandEnd]);
        cap.push(cap[0]!);
        patches.push({ polygon: cap });
      } else {
        const cap: Array<[number, number]> = [[lon0, firstBandEnd], [lon1, firstBandEnd]];
        for (let lon = lon1; lon >= lon0; lon -= 2) {
          cap.push([lon, terminatorLatAtLon(lon, subsolarLonDeg, subsolarLatDeg)]);
        }
        cap.push(cap[0]!);
        patches.push({ polygon: cap });
      }
    }

    // Remaining convex latitude-parallel quads to dark pole
    if (darkPoleLat > 0) {
      for (let lat0 = firstBandEnd; lat0 < darkPoleLat - 0.05; lat0 += maxLatStep) {
        const lat1 = Math.min(darkPoleLat, lat0 + maxLatStep);
        patches.push({
          polygon: [
            [lon0, lat0],
            [lon1, lat0],
            [lon1, lat1],
            [lon0, lat1],
            [lon0, lat0],
          ],
        });
      }
    } else {
      for (let lat1 = firstBandEnd; lat1 > darkPoleLat + 0.05; lat1 -= maxLatStep) {
        const lat0 = Math.max(darkPoleLat, lat1 - maxLatStep);
        patches.push({
          polygon: [
            [lon0, lat0],
            [lon1, lat0],
            [lon1, lat1],
            [lon0, lat1],
            [lon0, lat0],
          ],
        });
      }
    }
  }

  const geom: TerminatorGeometryCache = {
    nightHemispherePolygon: {
      type: 'Feature',
      properties: {
        role: 'night-hemisphere',
        bucket,
        epistemicStatus: 'analytical-kepler',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [outerRing],
      },
    },
    nightHemispherePatches: patches,
    terminatorLine,
  };

  if (terminatorCache.size >= TERMINATOR_CACHE_MAX_ENTRIES) {
    const oldestKey = terminatorCache.keys().next().value;
    if (oldestKey !== undefined) terminatorCache.delete(oldestKey);
  }
  terminatorCache.set(bucket, geom);
  return { geom, cacheHit: false };
}

// ---- Scale 0: Earth Surface (L0) ----

export interface EarthSurfaceFrameData {
  readonly kind: 'earth';
  readonly gmstDeg: number;
  readonly subsolar: {
    readonly lat: number;
    readonly lon: number;
    readonly declinationDeg: number;
    readonly rightAscensionDeg: number;
    readonly eclipticLonDeg: number;
    readonly epistemicStatus: 'analytical-kepler';
  };
  readonly sublunar: {
    readonly lat: number;
    readonly lon: number;
    readonly distanceKm: number;
    readonly phase: number;
    readonly phaseLabel: string;
    readonly illuminationPct: number;
    readonly lunarAgeDays: number;
    readonly tidalAlignmentIndex: number;
    readonly epistemicStatus: 'analytical-kepler';
  };
  readonly terminatorBucket: number;
  readonly terminatorCacheHit: boolean;
  readonly terminatorLine: ReadonlyArray<[number, number]>;
  readonly nightHemispherePolygon: TerminatorGeometryCache['nightHemispherePolygon'];
  readonly nightHemispherePatches: TerminatorGeometryCache['nightHemispherePatches'];
  readonly epistemicStatus: 'analytical-kepler';
}

export function computeEarthSurfaceFrame(epochMs: number): EarthSurfaceFrameData {
  const bucket = Math.floor(epochMs / TERMINATOR_QUANTIZATION_MS);
  const quantizedMs = bucket * TERMINATOR_QUANTIZATION_MS;
  const jd = epochMsToJulianDate(quantizedMs);
  const gmstDeg = computeGmstDegrees(jd);
  const sun = computeSolarEquatorial(jd);
  const subsolarLon = wrapDeg180(sun.raDeg - gmstDeg);
  const { geom, cacheHit } = getOrBuildTerminatorGeometry(bucket, subsolarLon, sun.decDeg);

  const moon = computeLunarScalar(jd, sun);
  const sublunarLon = wrapDeg180(moon.raDeg - gmstDeg);

  return {
    kind: 'earth',
    gmstDeg: round(gmstDeg, 3),
    subsolar: {
      lat: round(sun.decDeg, 3),
      lon: round(subsolarLon, 3),
      declinationDeg: round(sun.decDeg, 3),
      rightAscensionDeg: round(sun.raDeg, 3),
      eclipticLonDeg: round(sun.eclipticLonDeg, 3),
      epistemicStatus: 'analytical-kepler',
    },
    sublunar: {
      lat: round(moon.decDeg, 3),
      lon: round(sublunarLon, 3),
      distanceKm: moon.distanceKm,
      phase: moon.phase,
      phaseLabel: moon.phaseLabel,
      illuminationPct: moon.illuminationPct,
      lunarAgeDays: moon.lunarAgeDays,
      tidalAlignmentIndex: moon.tidalAlignmentIndex,
      epistemicStatus: 'analytical-kepler',
    },
    terminatorBucket: bucket,
    terminatorCacheHit: cacheHit,
    terminatorLine: geom.terminatorLine,
    nightHemispherePolygon: geom.nightHemispherePolygon,
    nightHemispherePatches: geom.nightHemispherePatches,
    epistemicStatus: 'analytical-kepler',
  };
}

// ---- Scale 1: Earth–Moon System (L1, GCRS-ECI, km) ----

export interface OrbitalShellSpec {
  readonly id: 'leo' | 'meo' | 'geo';
  readonly name: string;
  readonly altitudeKm: number;
  readonly radiusKm: number;
  readonly description: string;
  readonly epistemicStatus: 'observed-catalog';
}

export interface EarthMoonFrameData {
  readonly kind: 'earth-moon';
  readonly earth: {
    readonly id: 'earth';
    readonly name: 'Earth';
    readonly objectType: 'Planet';
    readonly rid: string;
    readonly positionKm: [0, 0, 0];
    readonly radiusKm: 6371;
    readonly axialTiltDeg: 23.4393;
    readonly gmstDeg: number;
    readonly epistemicStatus: 'observed-catalog';
    readonly childScale: 'earth';
    readonly parentScale: 'solar-system';
  };
  readonly moon: {
    readonly id: 'moon';
    readonly name: 'Moon';
    readonly objectType: 'NaturalSatellite';
    readonly rid: string;
    readonly positionKm: [number, number, number];
    readonly distanceKm: number;
    readonly radiusKm: 1737.4;
    readonly inclinationDeg: 5.145;
    readonly phase: number;
    readonly phaseLabel: string;
    readonly illuminationPct: number;
    readonly lunarAgeDays: number;
    readonly tidalAlignmentIndex: number;
    readonly epistemicStatus: 'analytical-kepler';
    readonly childScale: null;
    readonly parentScale: 'solar-system';
  };
  readonly lunarOrbitPathKm: ReadonlyArray<[number, number, number]>;
  readonly sunDirectionEci: [number, number, number];
  readonly orbitalShells: ReadonlyArray<OrbitalShellSpec>;
  readonly epistemicStatus: 'analytical-kepler';
}

export function computeEarthMoonFrame(epochMs: number): EarthMoonFrameData {
  const jd = epochMsToJulianDate(epochMs);
  const gmstDeg = computeGmstDegrees(jd);
  const sun = computeSolarEquatorial(jd);
  const moon = computeLunarScalar(jd, sun);

  // 64-segment closed lunar orbital ellipse over one sidereal month (~27.321661 days).
  const lunarOrbitPathKm: Array<[number, number, number]> = [];
  const siderealDays = 27.321661;
  for (let i = 0; i <= 64; i += 1) {
    const sampleJd = jd + ((i - 32) / 64) * siderealDays;
    const sampleMoon = computeLunarScalar(sampleJd, sun);
    lunarOrbitPathKm.push(sampleMoon.positionEciKm);
  }

  return {
    kind: 'earth-moon',
    earth: {
      id: 'earth',
      name: 'Earth',
      objectType: 'Planet',
      rid: 'ri.ontology.yataverse.cosmic.earth-moon.earth',
      positionKm: [0, 0, 0],
      radiusKm: 6371,
      axialTiltDeg: 23.4393,
      gmstDeg: round(gmstDeg, 3),
      epistemicStatus: 'observed-catalog',
      childScale: 'earth',
      parentScale: 'solar-system',
    },
    moon: {
      id: 'moon',
      name: 'Moon',
      objectType: 'NaturalSatellite',
      rid: 'ri.ontology.yataverse.cosmic.earth-moon.moon',
      positionKm: moon.positionEciKm,
      distanceKm: moon.distanceKm,
      radiusKm: 1737.4,
      inclinationDeg: 5.145,
      phase: moon.phase,
      phaseLabel: moon.phaseLabel,
      illuminationPct: moon.illuminationPct,
      lunarAgeDays: moon.lunarAgeDays,
      tidalAlignmentIndex: moon.tidalAlignmentIndex,
      epistemicStatus: 'analytical-kepler',
      childScale: null,
      parentScale: 'solar-system',
    },
    lunarOrbitPathKm,
    sunDirectionEci: [
      round(sun.unitEci[0], 5),
      round(sun.unitEci[1], 5),
      round(sun.unitEci[2], 5),
    ],
    orbitalShells: [
      {
        id: 'leo',
        name: 'LEO Shell (400 km)',
        altitudeKm: 400,
        radiusKm: 6771,
        description: 'Low Earth Orbit nominal altitude (ISS ~408 km)',
        epistemicStatus: 'observed-catalog',
      },
      {
        id: 'meo',
        name: 'MEO Shell (20,200 km)',
        altitudeKm: 20_200,
        radiusKm: 26_571,
        description: 'Medium Earth Orbit nominal GNSS altitude',
        epistemicStatus: 'observed-catalog',
      },
      {
        id: 'geo',
        name: 'GEO Shell (35,786 km)',
        altitudeKm: 35_786,
        radiusKm: 42_157,
        description: 'Geostationary equatorial orbit radius',
        epistemicStatus: 'observed-catalog',
      },
    ],
    epistemicStatus: 'analytical-kepler',
  };
}

// ---- Scale 2: Solar System (L2, SSB-ECLIPTIC-J2000, AU) ----

interface KeplerElementSpec {
  readonly id: string;
  readonly name: string;
  readonly a: number;
  readonly aDot: number;
  readonly e: number;
  readonly eDot: number;
  readonly inc: number;
  readonly incDot: number;
  readonly L: number;
  readonly LDot: number;
  readonly wBar: number;
  readonly wBarDot: number;
  readonly Om: number;
  readonly OmDot: number;
  readonly orbitalPeriodDays: number;
  readonly radiusKm: number;
  readonly colorRgb: [number, number, number];
}

// Standish / JPL Table 1 approximate J2000 Keplerian elements (1800–2050 AD rates).
const PLANET_ELEMENTS: ReadonlyArray<KeplerElementSpec> = Object.freeze([
  { id: 'mercury', name: 'Mercury', a: 0.38709927, aDot: 0.00000037, e: 0.20563593, eDot: 0.00001906, inc: 7.00497902, incDot: -0.00594749, L: 252.25032350, LDot: 149472.67411175, wBar: 77.45779628, wBarDot: 0.16047689, Om: 48.33076593, OmDot: -0.12534081, orbitalPeriodDays: 87.969, radiusKm: 2439.7, colorRgb: [148, 138, 126] },
  { id: 'venus', name: 'Venus', a: 0.72333566, aDot: 0.00000390, e: 0.00677672, eDot: -0.00004107, inc: 3.39467605, incDot: -0.00078890, L: 181.97909950, LDot: 58517.81538729, wBar: 131.60246718, wBarDot: 0.00268329, Om: 76.67984255, OmDot: -0.27769418, orbitalPeriodDays: 224.701, radiusKm: 6051.8, colorRgb: [202, 146, 68] },
  { id: 'earth', name: 'Earth', a: 1.00000261, aDot: 0.00000562, e: 0.01671123, eDot: -0.00004392, inc: -0.00001531, incDot: -0.01294668, L: 100.46457166, LDot: 35999.37244981, wBar: 102.93768193, wBarDot: 0.32327364, Om: 0.0, OmDot: 0.0, orbitalPeriodDays: 365.256, radiusKm: 6371.0, colorRgb: [29, 78, 216] },
  { id: 'mars', name: 'Mars', a: 1.52371034, aDot: 0.00001847, e: 0.09339410, eDot: 0.00007882, inc: 1.84969142, incDot: -0.00813131, L: -4.55343205, LDot: 19140.30268499, wBar: -23.94362959, wBarDot: 0.44441088, Om: 49.55953891, OmDot: -0.29257343, orbitalPeriodDays: 686.980, radiusKm: 3389.5, colorRgb: [185, 56, 21] },
  { id: 'jupiter', name: 'Jupiter', a: 5.20288700, aDot: -0.00011607, e: 0.04838624, eDot: -0.00013253, inc: 1.30439695, incDot: -0.00183714, L: 34.39644051, LDot: 3034.74612775, wBar: 14.72847983, wBarDot: 0.21252668, Om: 100.47390909, OmDot: 0.20469106, orbitalPeriodDays: 4332.589, radiusKm: 69911, colorRgb: [180, 118, 72] },
  { id: 'saturn', name: 'Saturn', a: 9.53667594, aDot: -0.00125060, e: 0.05386179, eDot: -0.00050991, inc: 2.48599187, incDot: 0.00193609, L: 49.95424423, LDot: 1222.49362201, wBar: 92.59887831, wBarDot: -0.41897216, Om: 113.66242448, OmDot: -0.28867794, orbitalPeriodDays: 10759.22, radiusKm: 58232, colorRgb: [194, 162, 92] },
  { id: 'uranus', name: 'Uranus', a: 19.18916464, aDot: -0.00196176, e: 0.04725744, eDot: -0.00004397, inc: 0.77263783, incDot: -0.00242939, L: 313.23810451, LDot: 428.48202785, wBar: 170.95427630, wBarDot: 0.40805281, Om: 74.01692503, OmDot: 0.04240589, orbitalPeriodDays: 30688.5, radiusKm: 25362, colorRgb: [15, 118, 110] },
  { id: 'neptune', name: 'Neptune', a: 30.06992276, aDot: 0.00026291, e: 0.00859048, eDot: 0.00005105, inc: 1.77004347, incDot: 0.00035372, L: -55.12002969, LDot: 218.45945325, wBar: 44.96476227, wBarDot: -0.32241464, Om: 131.78422574, OmDot: -0.00508664, orbitalPeriodDays: 60182.0, radiusKm: 24622, colorRgb: [37, 99, 235] },
]);

function solveKeplerEccentricAnomaly(meanAnomRad: number, e: number): number {
  let E = meanAnomRad;
  for (let i = 0; i < 5; i += 1) {
    const f = E - e * Math.sin(E) - meanAnomRad;
    const fp = 1 - e * Math.cos(E);
    E -= f / fp;
  }
  return E;
}

function rotateOrbitalToEcliptic(
  xPrime: number,
  yPrime: number,
  wRad: number,
  omRad: number,
  iRad: number,
): [number, number, number] {
  const cosW = Math.cos(wRad);
  const sinW = Math.sin(wRad);
  const cosO = Math.cos(omRad);
  const sinO = Math.sin(omRad);
  const cosI = Math.cos(iRad);
  const sinI = Math.sin(iRad);

  const x = (cosW * cosO - sinW * sinO * cosI) * xPrime + (-sinW * cosO - cosW * sinO * cosI) * yPrime;
  const y = (cosW * sinO + sinW * cosO * cosI) * xPrime + (-sinW * sinO + cosW * cosO * cosI) * yPrime;
  const z = (sinW * sinI) * xPrime + (cosW * sinI) * yPrime;
  return [round(x, 5), round(y, 5), round(z, 5)];
}

export type EarthSeasonLabel =
  | 'Vernal Equinox'
  | 'Summer Solstice'
  | 'Autumnal Equinox'
  | 'Winter Solstice';

export interface SolarSystemPlanet {
  readonly id: string;
  readonly name: string;
  readonly objectType: 'Planet';
  readonly rid: string;
  readonly positionAu: [number, number, number];
  readonly distanceAu: number;
  readonly semiMajorAxisAu: number;
  readonly eccentricity: number;
  readonly inclinationDeg: number;
  readonly orbitalPeriodDays: number;
  readonly radiusKm: number;
  readonly heliocentricLonDeg: number;
  readonly colorRgb: [number, number, number];
  readonly orbitRingAu: ReadonlyArray<[number, number, number]>;
  readonly epistemicStatus: 'analytical-kepler';
  readonly childScale: 'earth-moon' | null;
  readonly parentScale: 'milky-way';
}

export interface SolarSystemFrameData {
  readonly kind: 'solar-system';
  readonly sun: {
    readonly id: 'sun';
    readonly name: 'Sun';
    readonly objectType: 'Star';
    readonly rid: string;
    readonly positionAu: [0, 0, 0];
    readonly radiusKm: 696_340;
    readonly epistemicStatus: 'observed-catalog';
    readonly childScale: null;
    readonly parentScale: 'milky-way';
  };
  readonly planets: ReadonlyArray<SolarSystemPlanet>;
  readonly earthOrbitalLongitudeDeg: number;
  readonly earthSeasonLabel: EarthSeasonLabel;
  readonly epistemicStatus: 'analytical-kepler';
}

function seasonFromApparentSunLon(apparentSunLonDeg: number): EarthSeasonLabel {
  const s = wrapDeg360(apparentSunLonDeg);
  if (s >= 45 && s < 135) return 'Summer Solstice';
  if (s >= 135 && s < 225) return 'Autumnal Equinox';
  if (s >= 225 && s < 315) return 'Winter Solstice';
  return 'Vernal Equinox';
}

export function computeSolarSystemFrame(epochMs: number): SolarSystemFrameData {
  const jd = epochMsToJulianDate(epochMs);
  const T = julianCenturiesJ2000(jd);
  const Te = clamp(T, -50, 50);

  const planets: SolarSystemPlanet[] = [];
  let earthHelioLon = 0;

  for (const el of PLANET_ELEMENTS) {
    const a = el.a + el.aDot * Te;
    const e = clamp(el.e + el.eDot * Te, 0, 0.95);
    const incDeg = el.inc + el.incDot * Te;
    const wBar = el.wBar + el.wBarDot * Te;
    const om = el.Om + el.OmDot * Te;
    const w = wBar - om;
    const L = wrapDeg360(el.L + el.LDot * T);
    const M = wrapDeg180(L - wBar);
    const E = solveKeplerEccentricAnomaly(M * DEG_TO_RAD, e);

    const wRad = w * DEG_TO_RAD;
    const omRad = om * DEG_TO_RAD;
    const iRad = incDeg * DEG_TO_RAD;
    const semiMinor = a * Math.sqrt(1 - e * e);

    const positionAu = rotateOrbitalToEcliptic(a * (Math.cos(E) - e), semiMinor * Math.sin(E), wRad, omRad, iRad);
    const distanceAu = round(Math.hypot(positionAu[0], positionAu[1], positionAu[2]), 4);
    const heliocentricLonDeg = round(wrapDeg360(Math.atan2(positionAu[1], positionAu[0]) * RAD_TO_DEG), 3);

    if (el.id === 'earth') earthHelioLon = heliocentricLonDeg;

    const orbitRingAu: Array<[number, number, number]> = [];
    for (let k = 0; k <= 72; k += 1) {
      const ang = (k / 72) * Math.PI * 2;
      orbitRingAu.push(rotateOrbitalToEcliptic(a * (Math.cos(ang) - e), semiMinor * Math.sin(ang), wRad, omRad, iRad));
    }

    planets.push({
      id: el.id,
      name: el.name,
      objectType: 'Planet',
      rid: `ri.ontology.yataverse.cosmic.solar-system.${el.id}`,
      positionAu,
      distanceAu,
      semiMajorAxisAu: round(a, 4),
      eccentricity: round(e, 5),
      inclinationDeg: round(incDeg, 3),
      orbitalPeriodDays: el.orbitalPeriodDays,
      radiusKm: el.radiusKm,
      heliocentricLonDeg,
      colorRgb: el.colorRgb,
      orbitRingAu,
      epistemicStatus: 'analytical-kepler',
      childScale: el.id === 'earth' ? 'earth-moon' : null,
      parentScale: 'milky-way',
    });
  }

  return {
    kind: 'solar-system',
    sun: {
      id: 'sun',
      name: 'Sun',
      objectType: 'Star',
      rid: 'ri.ontology.yataverse.cosmic.solar-system.sun',
      positionAu: [0, 0, 0],
      radiusKm: 696_340,
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'milky-way',
    },
    planets,
    earthOrbitalLongitudeDeg: earthHelioLon,
    earthSeasonLabel: seasonFromApparentSunLon(earthHelioLon + 180),
    epistemicStatus: 'analytical-kepler',
  };
}

// ---- Scale 3: Milky Way Galaxy (L3, GALACTOCENTRIC-KPC, Myr) ----

export interface MilkyWayLandmark {
  readonly id: string;
  readonly name: string;
  readonly objectType: 'SupermassiveBlackHole' | 'StarSystem' | 'Star' | 'Nebula';
  readonly rid: string;
  readonly positionKpc: [number, number, number];
  readonly distanceFromCenterKpc: number;
  readonly note: string;
  readonly epistemicStatus: EpistemicStatus;
  readonly childScale: 'solar-system' | null;
  readonly parentScale: 'cosmos';
}

export interface MilkyWayFrameData {
  readonly kind: 'milky-way';
  readonly deltaMyr: number;
  readonly galacticYearsElapsed: number;
  readonly solarRadiusKpc: 8.178;
  readonly solarOrbitalPeriodMyr: 225;
  readonly solarOrbitalSpeedKmS: 230;
  readonly solarVerticalOscillationPeriodMyr: 64;
  readonly solarPositionKpc: [number, number, number];
  readonly solarOrbitRingKpc: ReadonlyArray<[number, number, number]>;
  readonly spiralArms: ReadonlyArray<MilkyWaySpiralArm>;
  readonly spiralArmsCacheHit: boolean;
  readonly landmarks: ReadonlyArray<MilkyWayLandmark>;
  readonly epistemicStatus: 'model-derived';
}

function buildSpiralArm(id: string, name: string, startAngleDeg: number, r0: number, pitchDeg: number, turns: number): MilkyWaySpiralArm {
  const k = Math.tan(pitchDeg * DEG_TO_RAD);
  const startRad = startAngleDeg * DEG_TO_RAD;
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < 48; i += 1) {
    const t = i / 47;
    const dTheta = t * turns * Math.PI * 2;
    const r = Math.min(16.5, r0 * Math.exp(k * dTheta));
    const theta = startRad + dTheta;
    pts.push([round(r * Math.cos(theta), 3), round(r * Math.sin(theta), 3), 0]);
  }
  return { id, name, epistemicStatus: 'model-derived', pointsKpc: pts };
}

function getOrBuildMilkyWayArms(): { arms: ReadonlyArray<MilkyWaySpiralArm>; cacheHit: boolean } {
  if (cachedMilkyWayArms) return { arms: cachedMilkyWayArms, cacheHit: true };
  // 4 primary logarithmic arms + local Orion Spur (schematic model-derived diagram).
  const orionSpur: MilkyWaySpiralArm = {
    id: 'orion-spur',
    name: 'Orion Spur',
    epistemicStatus: 'model-derived',
    pointsKpc: Array.from({ length: 48 }, (_, i) => {
      const t = i / 47;
      const theta = (158 + t * 44) * DEG_TO_RAD;
      const r = 7.6 + t * 1.15;
      return [round(r * Math.cos(theta), 3), round(r * Math.sin(theta), 3), 0] as [number, number, number];
    }),
  };
  cachedMilkyWayArms = Object.freeze([
    buildSpiralArm('norma-outer', 'Norma–Outer Arm', 20, 2.2, 12.2, 1.38),
    buildSpiralArm('scutum-centaurus', 'Scutum–Centaurus Arm', 110, 2.2, 12.2, 1.38),
    buildSpiralArm('sagittarius-carina', 'Sagittarius–Carina Arm', 200, 2.2, 12.2, 1.35),
    buildSpiralArm('perseus', 'Perseus Arm', 290, 2.2, 12.2, 1.35),
    orionSpur,
  ]);
  return { arms: cachedMilkyWayArms, cacheHit: false };
}

function galacticSphericalToKpcOffset(lDeg: number, bDeg: number, distKpc: number): [number, number, number] {
  const cosB = cosDeg(bDeg);
  return [
    distKpc * cosB * cosDeg(lDeg),
    distKpc * cosB * sinDeg(lDeg),
    distKpc * sinDeg(bDeg),
  ];
}

export function computeMilkyWayFrame(epochMs: number): MilkyWayFrameData {
  const { arms, cacheHit } = getOrBuildMilkyWayArms();
  const deltaMyr = (epochMs - J2000_EPOCH_MS) / MS_PER_MYR;
  const r0 = 8.178; // GRAVITY Collaboration 2019
  const periodMyr = 225;
  const verticalPeriodMyr = 64;
  const theta = Math.PI - (2 * Math.PI * deltaMyr) / periodMyr;
  const zPhase0 = Math.asin(0.0208 / 0.070);
  const sx = round(r0 * Math.cos(theta), 4);
  const sy = round(r0 * Math.sin(theta), 4);
  const sz = round(0.070 * Math.sin((2 * Math.PI * deltaMyr) / verticalPeriodMyr + zPhase0), 4);

  const solarOrbitRingKpc: Array<[number, number, number]> = [];
  for (let i = 0; i <= 72; i += 1) {
    const a = (i / 72) * Math.PI * 2;
    solarOrbitRingKpc.push([round(r0 * Math.cos(a), 3), round(r0 * Math.sin(a), 3), 0]);
  }

  const relOffset = (lDeg: number, bDeg: number, distKpc: number): [number, number, number] => {
    const [dx, dy, dz] = galacticSphericalToKpcOffset(lDeg, bDeg, distKpc);
    return [round(sx + dx, 4), round(sy + dy, 4), round(sz + dz, 4)];
  };

  const ac = relOffset(315.73, -0.68, 0.00134);
  const sirius = relOffset(227.23, -8.89, 0.00264);
  const vega = relOffset(67.45, 19.24, 0.00768);
  const m42 = relOffset(209.01, -19.38, 0.412);
  const m1 = relOffset(184.56, -5.78, 2.0);

  const landmarks: MilkyWayLandmark[] = [
    {
      id: 'sgr-a',
      name: 'Sgr A*',
      objectType: 'SupermassiveBlackHole',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.sgr-a',
      positionKpc: [0, 0, 0],
      distanceFromCenterKpc: 0,
      note: 'Galactic Center SMBH (~4.15 million solar masses)',
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'cosmos',
    },
    {
      id: 'solar-system',
      name: 'Solar System / Orion Spur',
      objectType: 'StarSystem',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.solar-system',
      positionKpc: [sx, sy, sz],
      distanceFromCenterKpc: r0,
      note: '225 Myr galactic orbit, ~230 km/s, ±70 pc vertical oscillation',
      epistemicStatus: 'model-derived',
      childScale: 'solar-system',
      parentScale: 'cosmos',
    },
    {
      id: 'alpha-centauri',
      name: 'Alpha Centauri',
      objectType: 'Star',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.alpha-centauri',
      positionKpc: ac,
      distanceFromCenterKpc: round(Math.hypot(ac[0], ac[1], ac[2]), 3),
      note: 'Nearest stellar system to Sun (1.34 pc / 4.37 ly)',
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'cosmos',
    },
    {
      id: 'sirius',
      name: 'Sirius',
      objectType: 'Star',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.sirius',
      positionKpc: sirius,
      distanceFromCenterKpc: round(Math.hypot(sirius[0], sirius[1], sirius[2]), 3),
      note: 'Brightest star in Earth night sky (2.64 pc / 8.60 ly)',
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'cosmos',
    },
    {
      id: 'vega',
      name: 'Vega',
      objectType: 'Star',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.vega',
      positionKpc: vega,
      distanceFromCenterKpc: round(Math.hypot(vega[0], vega[1], vega[2]), 3),
      note: 'Solar apex benchmark star (7.68 pc / 25.04 ly)',
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'cosmos',
    },
    {
      id: 'orion-nebula',
      name: 'Orion Nebula (M42)',
      objectType: 'Nebula',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.orion-nebula',
      positionKpc: m42,
      distanceFromCenterKpc: round(Math.hypot(m42[0], m42[1], m42[2]), 3),
      note: 'Nearest massive star-forming H II region (~0.412 kpc from Sun)',
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'cosmos',
    },
    {
      id: 'crab-nebula',
      name: 'Crab Nebula (M1)',
      objectType: 'Nebula',
      rid: 'ri.ontology.yataverse.cosmic.milky-way.crab-nebula',
      positionKpc: m1,
      distanceFromCenterKpc: round(Math.hypot(m1[0], m1[1], m1[2]), 3),
      note: 'SN 1054 supernova remnant (~2.0 kpc toward galactic anticenter)',
      epistemicStatus: 'observed-catalog',
      childScale: null,
      parentScale: 'cosmos',
    },
  ];

  return {
    kind: 'milky-way',
    deltaMyr: round(deltaMyr, 3),
    galacticYearsElapsed: round(deltaMyr / periodMyr, 4),
    solarRadiusKpc: r0,
    solarOrbitalPeriodMyr: periodMyr,
    solarOrbitalSpeedKmS: 230,
    solarVerticalOscillationPeriodMyr: verticalPeriodMyr,
    solarPositionKpc: [sx, sy, sz],
    solarOrbitRingKpc,
    spiralArms: arms,
    spiralArmsCacheHit: cacheHit,
    landmarks,
    epistemicStatus: 'model-derived',
  };
}

// ---- Scale 4: Cosmos / Local Group / Laniakea (L4, LOCAL-GROUP-MPC, Gyr) ----

export interface CosmosNode {
  readonly id: string;
  readonly name: string;
  readonly objectType: 'Galaxy' | 'GalaxyGroup' | 'GalaxyCluster' | 'Supercluster';
  readonly rid: string;
  readonly galacticLonDeg: number;
  readonly galacticLatDeg: number;
  readonly distanceMpc: number;
  readonly projectedDistanceMpc: number;
  readonly positionMpc: [number, number, number];
  readonly projectedPositionMpc: [number, number, number];
  readonly note: string;
  readonly epistemicStatus: EpistemicStatus;
  readonly childScale: 'milky-way' | null;
  readonly parentScale: null;
}

export interface CosmosFrameData {
  readonly kind: 'cosmos';
  readonly deltaGyr: number;
  readonly cosmicAgeGyr: number;
  readonly hubbleConstantKmSMpc: 67.4;
  readonly hubbleScaleFactor: number;
  readonly cmbDipole: {
    readonly speedKmS: 369.82;
    readonly galacticLonDeg: 264.021;
    readonly galacticLatDeg: 48.253;
    readonly directionUnit: [number, number, number];
    readonly epistemicStatus: 'observed-catalog';
    readonly provenance: 'Planck 2018 (A&A 641, A1)';
  };
  readonly nodes: ReadonlyArray<CosmosNode>;
  readonly epistemicStatus: 'model-derived';
}

interface CosmosCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly objectType: CosmosNode['objectType'];
  readonly lDeg: number;
  readonly bDeg: number;
  readonly distanceMpc: number;
  readonly epistemicStatus: EpistemicStatus;
  readonly note: string;
  readonly childScale: 'milky-way' | null;
}

const COSMOS_CATALOG: ReadonlyArray<CosmosCatalogEntry> = Object.freeze([
  { id: 'milky-way', name: 'Milky Way', objectType: 'Galaxy', lDeg: 0, bDeg: 0, distanceMpc: 0, epistemicStatus: 'observed-catalog', note: 'Reference origin of Local Group frame', childScale: 'milky-way' },
  { id: 'lmc', name: 'LMC', objectType: 'Galaxy', lDeg: 280.47, bDeg: -32.89, distanceMpc: 0.05, epistemicStatus: 'observed-catalog', note: 'Large Magellanic Cloud satellite galaxy (0.050 Mpc)', childScale: null },
  { id: 'smc', name: 'SMC', objectType: 'Galaxy', lDeg: 302.81, bDeg: -44.33, distanceMpc: 0.062, epistemicStatus: 'observed-catalog', note: 'Small Magellanic Cloud satellite galaxy (0.062 Mpc)', childScale: null },
  { id: 'andromeda-m31', name: 'Andromeda (M31)', objectType: 'Galaxy', lDeg: 121.17, bDeg: -21.57, distanceMpc: 0.778, epistemicStatus: 'observed-catalog', note: 'Approaching Milky Way at ~110 km/s (0.778 Mpc catalog)', childScale: null },
  { id: 'triangulum-m33', name: 'Triangulum (M33)', objectType: 'Galaxy', lDeg: 133.61, bDeg: -31.33, distanceMpc: 0.859, epistemicStatus: 'observed-catalog', note: 'Third-largest Local Group spiral galaxy (0.859 Mpc)', childScale: null },
  { id: 'm81-group', name: 'M81 Group', objectType: 'GalaxyGroup', lDeg: 142.09, bDeg: 40.90, distanceMpc: 3.6, epistemicStatus: 'observed-catalog', note: 'Nearby galaxy group including M81 & M82 (3.6 Mpc)', childScale: null },
  { id: 'centaurus-a', name: 'Centaurus A', objectType: 'GalaxyGroup', lDeg: 309.52, bDeg: 19.42, distanceMpc: 3.8, epistemicStatus: 'observed-catalog', note: 'Closest active radio galaxy group (3.8 Mpc)', childScale: null },
  { id: 'virgo-cluster', name: 'Virgo Cluster', objectType: 'GalaxyCluster', lDeg: 283.78, bDeg: 74.49, distanceMpc: 16.5, epistemicStatus: 'observed-catalog', note: 'Rich center of the Virgo Supercluster (16.5 Mpc)', childScale: null },
  { id: 'great-attractor', name: 'Great Attractor / Norma', objectType: 'Supercluster', lDeg: 325.3, bDeg: -7.2, distanceMpc: 65.0, epistemicStatus: 'model-derived', note: 'Gravitational anomaly in Laniakea (~65 Mpc)', childScale: null },
  { id: 'shapley-supercluster', name: 'Shapley Supercluster', objectType: 'Supercluster', lDeg: 311.5, bDeg: 32.3, distanceMpc: 200.0, epistemicStatus: 'observed-catalog', note: 'Largest concentration of galaxies in nearby universe (200 Mpc)', childScale: null },
]);

export function computeCosmosFrame(epochMs: number): CosmosFrameData {
  const deltaGyr = (epochMs - J2000_EPOCH_MS) / MS_PER_GYR;
  const cosmicAgeGyr = round(BASE_COSMIC_AGE_GYR + deltaGyr, 4);
  const hubbleScaleFactor = round(Math.max(0.25, 1 + 0.0689 * deltaGyr), 4);

  const cmbL = 264.021;
  const cmbB = 48.253;
  const [ux, uy, uz] = galacticSphericalToKpcOffset(cmbL, cmbB, 1);

  const nodes: CosmosNode[] = COSMOS_CATALOG.map((entry) => {
    const [bx, by, bz] = galacticSphericalToKpcOffset(entry.lDeg, entry.bDeg, entry.distanceMpc);
    let projectedDistanceMpc = entry.distanceMpc;
    if (entry.id === 'andromeda-m31') {
      // ~110 km/s approach ≈ 0.1125 Mpc/Gyr (bounded to avoid crossing zero in schematic view).
      projectedDistanceMpc = Math.max(0.05, entry.distanceMpc - 0.1125 * deltaGyr);
    } else if (entry.distanceMpc > 5) {
      projectedDistanceMpc = entry.distanceMpc * hubbleScaleFactor;
    }
    const [px, py, pz] = galacticSphericalToKpcOffset(entry.lDeg, entry.bDeg, projectedDistanceMpc);
    return {
      id: entry.id,
      name: entry.name,
      objectType: entry.objectType,
      rid: `ri.ontology.yataverse.cosmic.cosmos.${entry.id}`,
      galacticLonDeg: entry.lDeg,
      galacticLatDeg: entry.bDeg,
      distanceMpc: entry.distanceMpc,
      projectedDistanceMpc: round(projectedDistanceMpc, 4),
      positionMpc: [round(bx, 4), round(by, 4), round(bz, 4)],
      projectedPositionMpc: [round(px, 4), round(py, 4), round(pz, 4)],
      note: entry.note,
      epistemicStatus: entry.epistemicStatus,
      childScale: entry.childScale,
      parentScale: null,
    };
  });

  return {
    kind: 'cosmos',
    deltaGyr: round(deltaGyr, 4),
    cosmicAgeGyr,
    hubbleConstantKmSMpc: 67.4,
    hubbleScaleFactor,
    cmbDipole: {
      speedKmS: 369.82,
      galacticLonDeg: cmbL,
      galacticLatDeg: cmbB,
      directionUnit: [round(ux, 5), round(uy, 5), round(uz, 5)],
      epistemicStatus: 'observed-catalog',
      provenance: 'Planck 2018 (A&A 641, A1)',
    },
    nodes,
    epistemicStatus: 'model-derived',
  };
}

// ---- Scale-Gated Lazy Dispatcher ----

export type CosmicScaleDataMap = {
  earth: EarthSurfaceFrameData;
  'earth-moon': EarthMoonFrameData;
  'solar-system': SolarSystemFrameData;
  'milky-way': MilkyWayFrameData;
  cosmos: CosmosFrameData;
};

export type CosmicScaleEvaluatorMap = {
  [K in CosmicScaleId]: (epochMs: number) => CosmicScaleDataMap[K];
};

export interface ComputeBudgetReceipt {
  readonly activeScale: CosmicScaleId;
  readonly computedModules: readonly string[];
  readonly skippedModules: readonly string[];
  readonly skippedScalesCount: number;
  readonly computeDurationMs: number;
  readonly quantizedStepMs: number;
  readonly epistemicStatus: EpistemicStatus;
}

export interface CosmicScaleFrameResult<K extends CosmicScaleId = CosmicScaleId> {
  readonly scale: K;
  readonly frame: CosmicReferenceFrame;
  readonly epochMs: number;
  readonly jd: number;
  readonly formattedTime: string;
  readonly ledgerObservedAt: string;
  readonly data: CosmicScaleDataMap[K];
  readonly computeBudgetReceipt: ComputeBudgetReceipt;
}

export interface EvaluateCosmicScaleOptions {
  readonly evaluators?: Partial<CosmicScaleEvaluatorMap>;
  readonly ledgerObservedAt?: string;
}

export function evaluateCosmicScaleFrame<K extends CosmicScaleId>(
  scale: K,
  epochMs: number,
  options: EvaluateCosmicScaleOptions = {},
): CosmicScaleFrameResult<K> {
  const frame = COSMIC_REFERENCE_FRAMES[scale];
  const t0 = nowPerfMs();
  const ev = options.evaluators;

  let data: CosmicScaleDataMap[CosmicScaleId];
  switch (scale) {
    case 'earth':
      data = (ev?.earth ?? computeEarthSurfaceFrame)(epochMs);
      break;
    case 'earth-moon':
      data = (ev?.['earth-moon'] ?? computeEarthMoonFrame)(epochMs);
      break;
    case 'solar-system':
      data = (ev?.['solar-system'] ?? computeSolarSystemFrame)(epochMs);
      break;
    case 'milky-way':
      data = (ev?.['milky-way'] ?? computeMilkyWayFrame)(epochMs);
      break;
    case 'cosmos':
      data = (ev?.cosmos ?? computeCosmosFrame)(epochMs);
      break;
  }

  const computeDurationMs = round(Math.max(0, nowPerfMs() - t0), 3);
  const computedModules = [...COSMIC_SCALE_MODULES[scale]];
  const skippedModules: string[] = [];
  for (const s of COSMIC_SCALES) {
    if (s !== scale) skippedModules.push(...COSMIC_SCALE_MODULES[s]);
  }

  const ledgerObservedAt =
    options.ledgerObservedAt
    ?? (Math.abs(epochMs) <= MAX_JS_DATE_MS ? new Date(epochMs).toISOString() : '2026-12-29T00:00:00.000Z');

  return {
    scale,
    frame,
    epochMs,
    jd: round(epochMsToJulianDate(epochMs), 6),
    formattedTime: formatCosmicTime(epochMs, scale),
    ledgerObservedAt,
    data: data as CosmicScaleDataMap[K],
    computeBudgetReceipt: {
      activeScale: scale,
      computedModules,
      skippedModules,
      skippedScalesCount: COSMIC_SCALES.length - 1,
      computeDurationMs,
      quantizedStepMs: frame.quantizedStepMs,
      epistemicStatus: frame.epistemicStatus,
    },
  };
}
