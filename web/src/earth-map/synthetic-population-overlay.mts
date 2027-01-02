// AWAI-5056 Wave 4: Browser-safe deck.gl _GlobeView L0 overlay for synthetic-population
// aggregate entities (country-level choropleth-style graded points).
//
// Strictly browser-safe: zero Node built-in imports, zero external host fetches.
// Data is the committed generated dataset (ontology/geo-domains/
// synthetic-population-l0-dataset.generated.mts): per-country values with apex
// deterministic rids for population; GDP per capita / life expectancy rids use the
// identical apex algorithm computed at generation time.
//
// URL selection: ?overlay=synthpop&synthpop-indicator=demo.population-total&synthpop-year=2024
// (defaults: population, 2024). Future buckets: none are fabricated — the UN WPP 2024
// Data Portal data routes probed 404 in Wave 4 (see apex PENDING_REASONS).
//
// Cosmic-Scale Lazy LOD: returns inactive immediately off L0-earth-surface or when disabled.
// Data != Authority: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { JEWEL_PALETTE_NIGHT, JEWEL_PALETTE_PAPER, type YataverseTheme } from '../atg/theme.mts';
import { DEFAULT_EARTH_MAP_PROJECTION, type EarthMapProjectionMode } from './projection-mode.mts';
import type { UnifiedScaleId } from './continuous-scale-zoom.mts';
import {
  SYNTH_POP_COUNTRY_TUPLES,
  SYNTH_POP_DATASET_RETRIEVED_AT,
  SYNTH_POP_GRID_TUPLES,
  SYNTH_POP_PREFECTURE_TUPLES,
  SYNTH_POP_SELECTABLE_INDICATORS,
  SYNTH_POP_YEARS,
} from '../../../ontology/geo-domains/synthetic-population-l0-dataset.generated.mts';

/** AWAI-5056 Wave 5 granularity tiers selectable via ?synthpop-geo=. */
export type SynthPopGeoTier = 'country' | 'prefecture' | 'grid';
export const SYNTH_POP_GEO_TIERS = ['country', 'prefecture', 'grid'] as const;

export const SYNTH_POP_OVERLAY_SCHEMA_VERSION = 'awai.synthetic-population.l0-globe-overlay.v1' as const;
export const SYNTH_POP_OVERLAY_ACTIVE_SCALE = 'L0-earth-surface' as const;
export const SYNTH_POP_OVERLAY_DEFAULT_INDICATOR = 'demo.population-total' as const;
export const SYNTH_POP_OVERLAY_DEFAULT_YEAR = '2024' as const;
export const SYNTH_POP_AUTHORITY_NOTICE =
  'Data != Authority (proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false)' as const;

export const SYNTH_POP_OVERLAY_GUARDRAILS = Object.freeze({
  schemaVersion: 'awai.synthetic-population.v1' as const,
  scaleLevel: SYNTH_POP_OVERLAY_ACTIVE_SCALE,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  piiExcluded: true as const,
  individualRowsStored: false as const,
  fullTextBytesHeld: 0 as const,
  r2Used: false as const,
  externalApisUsed: false as const,
  externalHosts: Object.freeze([] as const),
  datasetRetrievedAt: SYNTH_POP_DATASET_RETRIEVED_AT,
});

export interface SynthPopCountryPoint {
  readonly pointId: string;
  readonly aggregateRid: string;
  readonly indicatorId: string;
  readonly unit: string;
  readonly iso2: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly value: number;
  readonly year: string;
  readonly normalized: number;
  readonly epistemicStatus: 'observed';
}

export interface SynthPopDeckLayerDescriptor {
  readonly id: 'synthpop-l0-country-points';
  readonly domain: 'synthetic-population';
  readonly layerType: 'ScatterplotLayer';
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly pickable: boolean;
  readonly data: readonly SynthPopCountryPoint[];
  readonly props: Readonly<Record<string, unknown>>;
}

export interface SynthPopOverlayResult {
  readonly schemaVersion: typeof SYNTH_POP_OVERLAY_SCHEMA_VERSION;
  readonly active: boolean;
  readonly activeScale: string;
  readonly requiredScale: typeof SYNTH_POP_OVERLAY_ACTIVE_SCALE;
  readonly loadedScaleLevels: readonly string[];
  readonly eagerLoadSubEarth: false;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly indicatorId: string;
  readonly unit: string;
  readonly year: string;
  readonly availableYears: readonly string[];
  readonly layers: readonly SynthPopDeckLayerDescriptor[];
  readonly points: readonly SynthPopCountryPoint[];
  readonly computedPoints: number;
  readonly minValue: number | null;
  readonly maxValue: number | null;
  readonly guardrails: typeof SYNTH_POP_OVERLAY_GUARDRAILS;
}

export interface BuildSynthPopOverlayInput {
  readonly activeScale: CosmicScaleId | UnifiedScaleId | string;
  readonly enabled: boolean;
  readonly indicatorId?: string;
  readonly year?: string;
  readonly geoTier?: SynthPopGeoTier;
  readonly projectionMode?: EarthMapProjectionMode;
  readonly theme?: YataverseTheme;
}

export function parseSyntheticPopulationOverlayParams(
  searchOrUrl = '',
  hash = '',
): { readonly enabled: boolean; readonly indicatorId: string; readonly year: string; readonly geoTier: SynthPopGeoTier } {
  const read = (raw: string) => {
    const qIdx = raw.indexOf('?');
    const qs = new URLSearchParams(qIdx >= 0 ? raw.slice(qIdx + 1) : raw.startsWith('?') ? raw.slice(1) : raw);
    const overlay = qs.get('overlay') ?? '';
    const flag = qs.get('synthpop');
    const enabled = flag === '1' || overlay.split(',').map((t) => t.trim()).includes('synthpop');
    const indicatorId = qs.get('synthpop-indicator') ?? SYNTH_POP_OVERLAY_DEFAULT_INDICATOR;
    const year = qs.get('synthpop-year') ?? SYNTH_POP_OVERLAY_DEFAULT_YEAR;
    const geoRaw = qs.get('synthpop-geo') ?? 'country';
    const geoTier: SynthPopGeoTier = geoRaw === 'prefecture' || geoRaw === 'grid' ? geoRaw : 'country';
    return { enabled, indicatorId, year, geoTier };
  };
  const fromSearch = read(searchOrUrl);
  if (fromSearch.enabled || !hash) return fromSearch;
  const fromHash = read(hash.startsWith('#') ? hash.slice(1) : hash);
  return fromHash.enabled ? fromHash : fromSearch;
}

export function buildSyntheticPopulationGlobeOverlay(input: BuildSynthPopOverlayInput): SynthPopOverlayResult {
  const projectionMode: EarthMapProjectionMode = input.projectionMode ?? DEFAULT_EARTH_MAP_PROJECTION;
  const deckView: '_GlobeView' | 'MapView' = projectionMode === 'globe' ? '_GlobeView' : 'MapView';
  const theme: YataverseTheme = input.theme ?? 'paper';
  const indicatorId = input.indicatorId ?? SYNTH_POP_OVERLAY_DEFAULT_INDICATOR;
  const year = input.year ?? SYNTH_POP_OVERLAY_DEFAULT_YEAR;
  const empty = (active: boolean): SynthPopOverlayResult => Object.freeze({
    schemaVersion: SYNTH_POP_OVERLAY_SCHEMA_VERSION,
    active,
    activeScale: String(input.activeScale),
    requiredScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE,
    loadedScaleLevels: Object.freeze(active ? [SYNTH_POP_OVERLAY_ACTIVE_SCALE] as const : [] as const),
    eagerLoadSubEarth: false as const,
    projectionMode, deckView, theme, indicatorId,
    unit: SYNTH_POP_SELECTABLE_INDICATORS.find((s) => s.indicatorId === indicatorId)?.unit ?? '',
    year,
    availableYears: SYNTH_POP_YEARS,
    layers: Object.freeze([] as const),
    points: Object.freeze([] as const),
    computedPoints: 0, minValue: null, maxValue: null,
    guardrails: SYNTH_POP_OVERLAY_GUARDRAILS,
  });
  // Strict lazy LOD: zero dataset reads off-scale or when disabled.
  if (input.activeScale !== SYNTH_POP_OVERLAY_ACTIVE_SCALE || !input.enabled) return empty(false);

  const geoTier: SynthPopGeoTier = input.geoTier ?? 'country';
  const tierTuples = geoTier === 'prefecture' ? SYNTH_POP_PREFECTURE_TUPLES : geoTier === 'grid' ? SYNTH_POP_GRID_TUPLES : SYNTH_POP_COUNTRY_TUPLES;
  const rows = tierTuples.filter((t) => t[0] === indicatorId && t[7] === year);
  if (rows.length === 0) return empty(true);
  let min = Infinity, max = -Infinity;
  for (const t of rows) { if (t[5] < min) min = t[5]; if (t[5] > max) max = t[5]; }
  const lo = Math.log10(Math.max(min, 1e-12));
  const hi = Math.log10(Math.max(max, 1e-12));
  const unit = SYNTH_POP_SELECTABLE_INDICATORS.find((s) => s.indicatorId === indicatorId)?.unit ?? '';
  const points: SynthPopCountryPoint[] = rows.map((t) => {
    const normalized = hi > lo ? (Math.log10(Math.max(t[5], 1e-12)) - lo) / (hi - lo) : 0.5;
    return Object.freeze({
      pointId: `synthpop:${t[6]}`,
      aggregateRid: t[6],
      indicatorId: t[0],
      unit,
      iso2: t[1],
      name: t[2],
      lat: t[3],
      lon: t[4],
      position: [t[4], t[3]] as readonly [number, number],
      value: t[5],
      year: t[7],
      normalized,
      epistemicStatus: 'observed' as const,
    });
  });
  const palette = theme === 'night' ? JEWEL_PALETTE_NIGHT : JEWEL_PALETTE_PAPER;
  const vermilion = palette.vermilion.rgb;
  const cobalt = palette.cobalt.rgb;
  const layer: SynthPopDeckLayerDescriptor = Object.freeze({
    id: 'synthpop-l0-country-points' as const,
    domain: 'synthetic-population' as const,
    layerType: 'ScatterplotLayer' as const,
    deckView,
    theme,
    pickable: true,
    data: points,
    props: Object.freeze({
      getPosition: (d: SynthPopCountryPoint) => d.position,
      getRadius: (d: SynthPopCountryPoint) => 60000 + d.normalized * 260000,
      radiusMinPixels: 2.5,
      radiusMaxPixels: 22,
      billboard: true,
      getFillColor: (d: SynthPopCountryPoint) => [
        Math.round(cobalt[0] + (vermilion[0] - cobalt[0]) * d.normalized),
        Math.round(cobalt[1] + (vermilion[1] - cobalt[1]) * d.normalized),
        Math.round(cobalt[2] + (vermilion[2] - cobalt[2]) * d.normalized),
        235,
      ],
      updateTriggers: { getFillColor: [indicatorId, year, theme], getRadius: [indicatorId, year] },
    }),
  });
  return Object.freeze({
    schemaVersion: SYNTH_POP_OVERLAY_SCHEMA_VERSION,
    active: true,
    activeScale: String(input.activeScale),
    requiredScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE,
    loadedScaleLevels: Object.freeze([SYNTH_POP_OVERLAY_ACTIVE_SCALE] as const),
    eagerLoadSubEarth: false as const,
    projectionMode, deckView, theme, indicatorId, unit, year,
    availableYears: SYNTH_POP_YEARS,
    layers: Object.freeze([layer]),
    points,
    computedPoints: points.length,
    minValue: min, maxValue: max,
    guardrails: SYNTH_POP_OVERLAY_GUARDRAILS,
  });
}
