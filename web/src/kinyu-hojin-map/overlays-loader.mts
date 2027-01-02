// AWAI-5212: Pure browser-safe materializer for hydrated 2026-12-29 overlays
// (hojin-chishiki-wave4: 1,568 pts / 53 arcs; shijo-chishiki-wave2: 23 venues / 31 countries / 8 arcs).
// Zero node:* imports, zero private repo paths, zero external hosts.
import {
  OVERLAY_HOJIN_W4_ARCS,
  OVERLAY_HOJIN_W4_POINTS,
  OVERLAY_SHIJO_W2_ARCS,
  OVERLAY_SHIJO_W2_COUNTRIES,
  OVERLAY_SHIJO_W2_VENUES,
} from './overlays-20261229.generated.mts';

export interface HydratedHojinPoint {
  readonly pointId: string;
  readonly source: string;
  readonly name: string;
  readonly country: string;
  readonly city: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly entityKind: 'issuer' | 'nonprofit' | 'exchange';
  readonly licenseDisposition: 'admitted' | 'rejected';
  readonly license: string;
  readonly mic: string | null;
  readonly listedCount: number | null;
}

export interface HydratedHojinArc {
  readonly arcId: string;
  readonly fromCountry: string;
  readonly toCountry: string;
  readonly fromCoord: readonly [number, number];
  readonly toCoord: readonly [number, number];
  readonly count: number;
  readonly relKind: 'direct-parent' | 'ultimate-parent';
}

export interface HydratedShijoVenue {
  readonly venueId: string;
  readonly mic: string;
  readonly name: string;
  readonly countryIso2: string;
  readonly city: string;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly kind: string;
  readonly coordSource: string;
  readonly entityCount: number;
  readonly eventCount: number;
}

export interface HydratedShijoCountry {
  readonly iso2: string;
  readonly iso3: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly position: readonly [number, number];
  readonly coordSource: string;
  readonly issuerCount: number;
}

export interface HydratedShijoArc {
  readonly arcId: string;
  readonly fromVenue: string;
  readonly toVenue: string;
  readonly relKind: string;
  readonly count: number;
  readonly fromCoord: readonly [number, number];
  readonly toCoord: readonly [number, number];
}

export interface HydratedWaveOverlays20261229 {
  readonly hojinPoints: readonly HydratedHojinPoint[];
  readonly hojinArcs: readonly HydratedHojinArc[];
  readonly shijoVenues: readonly HydratedShijoVenue[];
  readonly shijoCountries: readonly HydratedShijoCountry[];
  readonly shijoArcs: readonly HydratedShijoArc[];
}

let cached: HydratedWaveOverlays20261229 | null = null;

export function getHydratedWaveOverlays20261229(): HydratedWaveOverlays20261229 {
  if (cached) return cached;
  const hojinPoints: HydratedHojinPoint[] = OVERLAY_HOJIN_W4_POINTS.map(
    ([pointId, source, name, country, city, lat, lon, entityKind, licenseDisposition, license, mic, listedCount]) => ({
      pointId,
      source,
      name,
      country,
      city,
      lat,
      lon,
      position: [lon, lat] as const,
      entityKind,
      licenseDisposition,
      license,
      mic,
      listedCount,
    }),
  );
  const hojinArcs: HydratedHojinArc[] = OVERLAY_HOJIN_W4_ARCS.map(
    ([arcId, fromCountry, toCountry, fromLon, fromLat, toLon, toLat, count, relKind]) => ({
      arcId,
      fromCountry,
      toCountry,
      fromCoord: [fromLon, fromLat] as const,
      toCoord: [toLon, toLat] as const,
      count,
      relKind,
    }),
  );
  const shijoVenues: HydratedShijoVenue[] = OVERLAY_SHIJO_W2_VENUES.map(
    ([venueId, mic, name, countryIso2, city, lat, lon, kind, coordSource, entityCount, eventCount]) => ({
      venueId,
      mic,
      name,
      countryIso2,
      city,
      lat,
      lon,
      position: [lon, lat] as const,
      kind,
      coordSource,
      entityCount,
      eventCount,
    }),
  );
  const shijoCountries: HydratedShijoCountry[] = OVERLAY_SHIJO_W2_COUNTRIES.map(
    ([iso2, iso3, name, lat, lon, coordSource, issuerCount]) => ({
      iso2,
      iso3,
      name,
      lat,
      lon,
      position: [lon, lat] as const,
      coordSource,
      issuerCount,
    }),
  );
  const shijoArcs: HydratedShijoArc[] = OVERLAY_SHIJO_W2_ARCS.map(
    ([arcId, fromVenue, toVenue, relKind, count, fromLon, fromLat, toLon, toLat]) => ({
      arcId,
      fromVenue,
      toVenue,
      relKind,
      count,
      fromCoord: [fromLon, fromLat] as const,
      toCoord: [toLon, toLat] as const,
    }),
  );
  cached = Object.freeze({
    hojinPoints: Object.freeze(hojinPoints),
    hojinArcs: Object.freeze(hojinArcs),
    shijoVenues: Object.freeze(shijoVenues),
    shijoCountries: Object.freeze(shijoCountries),
    shijoArcs: Object.freeze(shijoArcs),
  });
  return cached;
}
