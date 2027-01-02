// AWAI-4755: Pure client Web Worker SQL tables for live real-time ontology telemetry
// and verified L0 multi-domain /ipfs spatial shards (0 server SQL calls, zero node:* imports).
import type { RealtimeTelemetrySnapshot } from '../../../ontology/realtime/realtime-telemetry-ontology.mts';
import type { L0DomainShardEntity, L0DomainShardLink } from '../earth-map/l0-domain-shards-loader.mts';

export const PHASE3_SQL_TABLES = Object.freeze([
  'realtime_events',
  'realtime_stations',
  'realtime_space_weather',
  'realtime_links',
  'domain_shard_entities',
  'domain_shard_links',
] as const);

export type Phase3SqlTableName = (typeof PHASE3_SQL_TABLES)[number];

export interface Phase3SqlInput {
  readonly realtimeSnapshot?: RealtimeTelemetrySnapshot | null;
  readonly domainEntities?: readonly L0DomainShardEntity[];
  readonly domainLinks?: readonly L0DomainShardLink[];
}

export interface Phase3SqlRows {
  readonly realtime_events: Array<Record<string, unknown>>;
  readonly realtime_stations: Array<Record<string, unknown>>;
  readonly realtime_space_weather: Array<Record<string, unknown>>;
  readonly realtime_links: Array<Record<string, unknown>>;
  readonly domain_shard_entities: Array<Record<string, unknown>>;
  readonly domain_shard_links: Array<Record<string, unknown>>;
}

export function materializePhase3SqlTables(input: Phase3SqlInput = {}): Phase3SqlRows {
  const realtime_events: Array<Record<string, unknown>> = [];
  const realtime_stations: Array<Record<string, unknown>> = [];
  const realtime_space_weather: Array<Record<string, unknown>> = [];
  const realtime_links: Array<Record<string, unknown>> = [];

  const snap = input.realtimeSnapshot;
  const sourceByFeed = new Map<string, { status: string; observedAt: string | null; provenance: string }>();
  if (snap && Array.isArray(snap.sources)) {
    for (const s of snap.sources) {
      const prov = s.provenance ?? (s.status === 'live' ? 'observed' : s.status === 'pinned-fallback' ? 'pinned-fallback' : 'unavailable');
      sourceByFeed.set(s.feedId, { status: s.status, observedAt: s.observedAt, provenance: prov });
    }
  }
  if (snap && Array.isArray(snap.objects)) {
    for (const obj of snap.objects) {
      const srcMeta = sourceByFeed.get(obj.sourceFeed);
      const feedStatus = srcMeta?.status ?? (snap.freshness === 'pinned-ipfs-fallback' ? 'pinned-fallback' : 'live');
      const provenance = srcMeta?.provenance ?? (feedStatus === 'live' ? 'observed' : feedStatus === 'pinned-fallback' ? 'pinned-fallback' : 'unavailable');
      const feedObservedAt = srcMeta?.observedAt ?? snap.observedAt;
      if (obj.type === ':realtime/SeismicEvent') {
        realtime_events.push({
          id: obj.id,
          event_kind: 'seismic',
          object_type: obj.type,
          source_feed: obj.sourceFeed,
          title: obj.title,
          category: 'earthquake',
          magnitude: obj.magnitude,
          depth_km: obj.depthKm,
          lat: obj.lat,
          lon: obj.lon,
          tsunami_alert: obj.tsunamiAlert,
          alert_level: obj.alertLevel,
          nearest_hub_id: obj.nearestHubId,
          nearest_hub_distance_km: obj.nearestHubDistanceKm,
          occurred_at: obj.occurredAt,
          freshness: snap.freshness,
          feed_status: feedStatus,
          provenance,
          feed_observed_at: feedObservedAt,
          license: obj.license,
        });
      } else if (obj.type === ':realtime/EarthEvent') {
        realtime_events.push({
          id: obj.id,
          event_kind: 'earth',
          object_type: obj.type,
          source_feed: obj.sourceFeed,
          title: obj.title,
          category: obj.categoryTitle,
          magnitude: obj.magnitudeValue,
          depth_km: null,
          lat: obj.lat,
          lon: obj.lon,
          tsunami_alert: false,
          alert_level: obj.categoryId,
          nearest_hub_id: obj.nearestHubId,
          nearest_hub_distance_km: obj.nearestHubDistanceKm,
          occurred_at: obj.eventDate,
          freshness: snap.freshness,
          feed_status: feedStatus,
          provenance,
          feed_observed_at: feedObservedAt,
          license: obj.license,
        });
      } else if (obj.type === ':realtime/OrbitalStation') {
        realtime_stations.push({
          id: obj.id,
          object_type: obj.type,
          source_feed: obj.sourceFeed,
          name: obj.name,
          norad_cat_id: obj.noradCatId,
          object_id: obj.objectId,
          lat: obj.lat,
          lon: obj.lon,
          altitude_km: obj.altitudeKm,
          velocity_km_s: obj.velocityKmS,
          period_minutes: obj.periodMinutes,
          nearest_hub_id: obj.nearestHubId,
          nearest_hub_distance_km: obj.nearestHubDistanceKm,
          propagated_at: obj.propagatedAt,
          freshness: snap.freshness,
          feed_status: feedStatus,
          provenance,
          feed_observed_at: feedObservedAt,
          license: obj.license,
        });
      } else if (obj.type === ':realtime/SpaceWeatherObservation') {
        realtime_space_weather.push({
          id: obj.id,
          object_type: obj.type,
          source_feed: obj.sourceFeed,
          observed_at: obj.observedAt,
          kp_index: obj.kpIndex,
          g_scale: obj.gScale,
          solar_wind_speed_km_s: obj.solarWindSpeedKmS,
          solar_wind_density_cm3: obj.solarWindDensityCm3,
          xray_class: obj.xrayClass,
          xray_flux_wm2: obj.xrayFluxWm2,
          xray_energy_band: obj.xrayEnergyBand,
          freshness: snap.freshness,
          feed_status: feedStatus,
          provenance,
          feed_observed_at: feedObservedAt,
          license: obj.license,
        });
      }
    }
  }

  if (snap && Array.isArray(snap.links)) {
    for (const lnk of snap.links) {
      realtime_links.push({
        id: lnk.id,
        link_type: lnk.type,
        from_id: lnk.fromId,
        from_type: lnk.fromType,
        to_id: lnk.toId,
        to_domain: lnk.toDomain,
        to_type: lnk.toType,
        distance_km: lnk.distanceKm,
        label: lnk.label,
      });
    }
  }

  const domain_shard_entities: Array<Record<string, unknown>> = (input.domainEntities ?? []).map((e) => ({
    id: e.id,
    shard_id: e.shardId,
    domain_key: e.domainKey,
    domain: e.domain,
    name: e.name,
    entity_type: e.entityType,
    code: e.code,
    region: e.region,
    jurisdiction: e.jurisdiction,
    currency: e.currency,
    lat: e.lat,
    lon: e.lon,
    coordinate_precision: e.coordinatePrecision,
    license: e.license,
    wiki_href: e.wikiHref,
  }));

  const domain_shard_links: Array<Record<string, unknown>> = (input.domainLinks ?? []).map((l) => ({
    id: l.id,
    shard_id: l.shardId,
    domain_key: l.domainKey,
    from_id: l.fromId,
    to_id: l.toId,
    from_label: l.fromLabel,
    to_label: l.toLabel,
    link_type: l.linkType,
    currency_pair: l.currencyPair,
    distance_km: l.distanceKm,
  }));

  return {
    realtime_events,
    realtime_stations,
    realtime_space_weather,
    realtime_links,
    domain_shard_entities,
    domain_shard_links,
  };
}
