// AWAI-5252: Living Map Phase 2 pure ontology module — Bot / Collector Activity Ledger,
// Commit DAG nodes, -6h Replay checkpoints, RFC 9110 ETag matching, and Phase 3 horizon slot.
// Pure browser-safe TypeScript: zero node:* imports, zero DOM globals, zero external hosts,
// Node 22/24/26 strip-types compatible. ADR-0093 safe (zero secrets/host tokens/private IPs).
import {
  REALTIME_GLOBAL_HUBS,
  REALTIME_MAX_STALE_SEC,
  findNearestHub,
  parseUtcTimestampMs,
  type RealtimeFeedId,
  type RealtimeFreshnessMode,
  type RealtimeOntologyObject,
  type RealtimeScale,
  type RealtimeSourceStatus,
  type RealtimeTelemetrySnapshot,
} from './realtime-telemetry-ontology.mts';
import {
  SEAMLESS_MOBILITY_MANIFEST,
} from '../sub-earth/seamless-mobility-manifest.mts';

export const ACTIVITY_LEDGER_SCHEMA = 'yataverse.living-activity-ledger/v1' as const;
export const ACTIVITY_LEDGER_MAX_WINDOW_MIN = 360 as const; // -6h replay window
export const ACTIVITY_LEDGER_DEFAULT_WINDOW_MIN = 360 as const;
export const ACTIVITY_LEDGER_MAX_ENTRIES = 32 as const;
export const ACTIVITY_LEDGER_MAX_CHECKPOINTS = 16 as const;
export const ACTIVITY_LEDGER_MIN_K_ANONYMITY = 15 as const;

export type ActivityLedgerScaleFilter = RealtimeScale | 'tokyo' | 'sub-earth' | 'all';
export type ActivityLedgerRole = 'ingest' | 'commit' | 'verify';
export type ActivityLedgerProvenance = 'observed' | 'pinned-fallback' | 'bot-commit';

export interface ActivityGeoCoord {
  readonly lat: number;
  readonly lon: number;
}

export interface ActivityDeltaCounts {
  readonly added: number;
  readonly updated: number;
}

export interface ActivityLedgerEntry {
  readonly entryId: string;
  readonly actor: string;
  readonly role: ActivityLedgerRole;
  readonly scale: 'L0' | 'L1' | 'L2' | 'sub-earth';
  readonly region: string;
  readonly shardId: string;
  readonly hubId: string;
  readonly hubCoord: ActivityGeoCoord;
  readonly targetCoord: ActivityGeoCoord;
  readonly commitHead: string;
  readonly parentCommitHead: string | null;
  readonly etag: string;
  readonly commitSeq: number;
  readonly delta: ActivityDeltaCounts;
  readonly observedAt: string;
  readonly provenance: ActivityLedgerProvenance;
  readonly sqlPreview: string;
  readonly rid: string;
  readonly tableName: string;
  readonly summary: string;
  readonly epistemicStatus: 'observed';
  readonly feedId?: RealtimeFeedId | 'jma-edge-tokyo' | 'commit-dag';
  readonly kAnonymityMin?: number;
}

export interface ActivityReplayCheckpoint {
  readonly checkpointId: string;
  readonly observedAt: string;
  readonly offsetMin: number; // -360 .. 0
  readonly commitHead: string;
  readonly etag: string;
  readonly commitSeq: number;
  readonly entryCount: number;
  readonly objectCount: number;
  readonly addedCount: number;
  readonly updatedCount: number;
  readonly provenance: 'observed' | 'pinned-fallback';
  readonly entryIds: readonly string[];
}

export interface ActivityCommitDagNode {
  readonly commitHead: string;
  readonly parentCommitHead: string | null;
  readonly commitSeq: number;
  readonly actor: string;
  readonly shardId: string;
  readonly observedAt: string;
  readonly provenance: ActivityLedgerProvenance;
}

export interface ActivityCommitDag {
  readonly headCid: string;
  readonly parentCid: string | null;
  readonly depth: number;
  readonly nodes: readonly ActivityCommitDagNode[];
}

export interface ActivityHorizonSlot {
  readonly futureEnabled: false;
  readonly phase3Ready: true;
  readonly supportedLabels: readonly string[];
  readonly epistemicStatus: 'hypothesis';
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
}

export interface ActivityBotHealthSummary {
  readonly reportedCount: number;
  readonly okCount: number;
  readonly failingCount: number;
  readonly waitingOrPausedCount: number;
  readonly lastSupervisorAt: string | null;
  readonly hasStateCopyHead: boolean;
}

export interface ActivityLedgerDynamicInput {
  readonly freshness: 'live-jma-edge' | 'pinned-ipfs-fallback';
  readonly observedAt: string;
  readonly snapshotVersion: string | null;
  readonly pinnedFallbackCid: string;
  readonly weatherTempC: number | null;
  readonly weatherWindSpeedMs: number | null;
  readonly weatherRid: string | null;
  readonly humanFlowMeshCount: number;
  readonly stationRidershipCount: number;
  readonly trafficLinkCount: number;
  readonly kAnonymityMin: number;
}

export interface ActivityLedgerResponse {
  readonly ok: true;
  readonly schema: typeof ACTIVITY_LEDGER_SCHEMA;
  readonly scale: ActivityLedgerScaleFilter;
  readonly windowMin: number;
  readonly generatedAt: string;
  readonly head: {
    readonly cid: string;
    readonly etag: string;
    readonly seq: number;
    readonly snapshotVersion: string;
    readonly parentHead: string | null;
  };
  readonly freshness: {
    readonly mode: RealtimeFreshnessMode | 'pinned-ipfs-fallback';
    readonly liveFeedCount: number;
    readonly fallbackFeedCount: number;
    readonly unavailableFeedCount: number;
    readonly isStale: boolean;
  };
  readonly summary: {
    readonly entryCount: number;
    readonly observedCount: number;
    readonly fallbackCount: number;
    readonly botCommitCount: number;
    readonly activeCollectorCount: number;
    readonly botHealth?: ActivityBotHealthSummary;
  };
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly durableObjectsUsed: false;
  readonly externalBrowserHostsRequired: readonly [];
  readonly entries: readonly ActivityLedgerEntry[];
  readonly checkpoints: readonly ActivityReplayCheckpoint[];
  readonly commitDag: ActivityCommitDag;
  readonly horizon: ActivityHorizonSlot;
}

export const COLLECTOR_HUB_COORDS: Readonly<Record<string, { readonly id: string; readonly coord: ActivityGeoCoord }>> = Object.freeze({
  'usgs-earthquakes': Object.freeze({ id: 'san-francisco', coord: Object.freeze({ lat: 37.6198, lon: -122.3748 }) }),
  'nasa-eonet': Object.freeze({ id: 'new-york', coord: Object.freeze({ lat: 40.6398, lon: -73.7789 }) }),
  'noaa-swpc': Object.freeze({ id: 'new-york', coord: Object.freeze({ lat: 40.6398, lon: -73.7789 }) }),
  'celestrak-stations': Object.freeze({ id: 'frankfurt', coord: Object.freeze({ lat: 50.0267, lon: 8.5584 }) }),
  'jma-edge-tokyo': Object.freeze({ id: 'tokyo', coord: Object.freeze({ lat: 35.5497, lon: 139.787 }) }),
  'commit-dag': Object.freeze({ id: 'tokyo', coord: Object.freeze({ lat: 35.6812, lon: 139.7671 }) }),
});

const TOKYO_STATION_COORD: ActivityGeoCoord = Object.freeze({ lat: 35.6812, lon: 139.7671 });
const NOAA_BOULDER_COORD: ActivityGeoCoord = Object.freeze({ lat: 40.015, lon: -105.2705 });

const REALTIME_HUB_BY_ID = new Map(REALTIME_GLOBAL_HUBS.map((h) => [h.id, h] as const));

function escapeSqlLiteral(raw: string): string {
  return raw.replace(/'/g, "''");
}

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function deriveSeqFromMs(ms: number): number {
  // Stable monotonic pseudo-sequence grounded in UTC minute buckets since 2026-12-01.
  const epochStart = Date.UTC(2026, 11, 1, 0, 0, 0);
  if (!Number.isFinite(ms) || ms < epochStart) return 1;
  return Math.max(1, Math.floor((ms - epochStart) / 60_000));
}

function normalizeEtagValue(raw: string): string {
  return raw.replace(/^W\//i, '').replace(/^"|"$/g, '').trim();
}

/**
 * RFC 9110 weak comparison for conditional GET (`If-None-Match` -> `304 Not Modified`).
 */
export function matchesIfNoneMatch(ifNoneMatchHeader: string | null | undefined, currentEtag: string): boolean {
  if (!ifNoneMatchHeader || !currentEtag) return false;
  const trimmed = ifNoneMatchHeader.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;
  const target = normalizeEtagValue(currentEtag);
  if (!target) return false;
  for (const part of trimmed.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (candidate === '*') return true;
    if (normalizeEtagValue(candidate) === target) return true;
  }
  return false;
}

export function normalizeActivityScaleFilter(raw: string | null | undefined): ActivityLedgerScaleFilter | null {
  if (raw === null || raw === undefined || raw.trim() === '' || raw.trim().toLowerCase() === 'all') return 'all';
  const v = raw.trim().toLowerCase();
  if (v === 'l0' || v === 'earth') return 'L0';
  if (v === 'l1' || v === 'earth-moon') return 'L1';
  if (v === 'l2' || v === 'solar-system') return 'L2';
  if (v === 'tokyo' || v === 'jp-tokyo-marunouchi') return 'tokyo';
  if (v === 'sub-earth' || v === 'subearth') return 'sub-earth';
  return null;
}

export function normalizeActivityWindowMin(raw: string | null | undefined): number {
  if (!raw || raw.trim() === '') return ACTIVITY_LEDGER_DEFAULT_WINDOW_MIN;
  const v = raw.trim().toLowerCase();
  const match = /^(\d{1,3})(m|h)?$/.exec(v);
  if (!match) return ACTIVITY_LEDGER_DEFAULT_WINDOW_MIN;
  const n = Number(match[1]);
  const unit = match[2] ?? 'm';
  const mins = unit === 'h' ? n * 60 : n;
  if (!Number.isFinite(mins) || mins < 15) return 15;
  return Math.min(ACTIVITY_LEDGER_MAX_WINDOW_MIN, Math.round(mins));
}

export function createDisabledHorizonSlot(): ActivityHorizonSlot {
  return Object.freeze({
    futureEnabled: false,
    phase3Ready: true,
    supportedLabels: Object.freeze(['+24h', '+1y', '+10y'] as const),
    epistemicStatus: 'hypothesis',
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
  });
}

function getObjectTimestampMs(obj: RealtimeOntologyObject): number | null {
  if (obj.type === ':realtime/SeismicEvent') return parseUtcTimestampMs(obj.occurredAt);
  if (obj.type === ':realtime/EarthEvent') return parseUtcTimestampMs(obj.eventDate);
  if (obj.type === ':realtime/SpaceWeatherObservation') return parseUtcTimestampMs(obj.observedAt);
  return parseUtcTimestampMs(obj.epoch);
}

function computeFeedEntryDelta(
  source: RealtimeSourceStatus,
  objects: readonly RealtimeOntologyObject[],
  nowMs: number,
): ActivityDeltaCounts {
  const recentCutoffMs = nowMs - 60 * 60 * 1000;
  let recentCount = 0;
  for (const o of objects) {
    if (o.sourceFeed !== source.feedId) continue;
    const ms = getObjectTimestampMs(o);
    if (ms !== null && ms >= recentCutoffMs && ms <= nowMs + 5 * 60 * 1000) {
      recentCount += 1;
    }
  }
  if (source.status === 'pinned-fallback') {
    return { added: 0, updated: source.objectCount };
  }
  if (source.status === 'unavailable') {
    return { added: 0, updated: 0 };
  }
  const added = Math.min(source.objectCount, recentCount);
  const updated = Math.max(0, source.objectCount - added);
  return { added, updated };
}

function pickRepresentativeTarget(
  feedId: RealtimeFeedId,
  objects: readonly RealtimeOntologyObject[],
): {
  readonly coord: ActivityGeoCoord;
  readonly region: string;
  readonly shardId: string;
  readonly rid: string;
  readonly sqlPreview: string;
  readonly tableName: string;
  readonly summary: string;
  readonly hubId: string;
} {
  const feedObjects = objects.filter((o) => o.sourceFeed === feedId);
  if (feedId === 'usgs-earthquakes') {
    const quakes = feedObjects
      .filter((o) => o.type === ':realtime/SeismicEvent')
      .sort((a, b) => (b.magnitude - a.magnitude) || b.occurredAt.localeCompare(a.occurredAt));
    const top = quakes[0];
    if (top) {
      const hub = REALTIME_HUB_BY_ID.get(top.nearestHubId) ?? findNearestHub(top.lat, top.lon).hub;
      const safeId = escapeSqlLiteral(top.id);
      return {
        coord: { lat: top.lat, lon: top.lon },
        region: top.place || hub.label,
        shardId: `rt-seismic-${hub.id}`,
        rid: `ri.ontology.yataverse.seismic.${top.id}`,
        tableName: 'realtime_events',
        sqlPreview: `SELECT id, title, magnitude, depth_km, lat, lon, occurred_at, provenance\nFROM realtime_events\nWHERE id = '${safeId}';`,
        summary: `usgs-earthquakes: ${quakes.length} events (top M${top.magnitude.toFixed(1)} · ${hub.id})`,
        hubId: hub.id,
      };
    }
  }
  if (feedId === 'nasa-eonet') {
    const events = feedObjects
      .filter((o) => o.type === ':realtime/EarthEvent')
      .sort((a, b) => b.eventDate.localeCompare(a.eventDate));
    const top = events[0];
    if (top) {
      const hub = REALTIME_HUB_BY_ID.get(top.nearestHubId) ?? findNearestHub(top.lat, top.lon).hub;
      const safeId = escapeSqlLiteral(top.id);
      return {
        coord: { lat: top.lat, lon: top.lon },
        region: top.title || hub.label,
        shardId: `rt-eonet-${hub.id}`,
        rid: `ri.ontology.yataverse.eonet.${top.id}`,
        tableName: 'realtime_events',
        sqlPreview: `SELECT id, title, category, lat, lon, occurred_at, provenance\nFROM realtime_events\nWHERE id = '${safeId}';`,
        summary: `nasa-eonet: ${events.length} open events (${top.categoryId} · ${hub.id})`,
        hubId: hub.id,
      };
    }
  }
  if (feedId === 'noaa-swpc') {
    const obs = feedObjects.find((o) => o.type === ':realtime/SpaceWeatherObservation');
    if (obs) {
      const safeId = escapeSqlLiteral(obs.id);
      const kpLabel = typeof obs.kpIndex === 'number' ? `Kp ${obs.kpIndex.toFixed(1)}` : 'Kp —';
      const windLabel = typeof obs.solarWindSpeedKmS === 'number' ? `${Math.round(obs.solarWindSpeedKmS)} km/s` : 'wind —';
      return {
        coord: NOAA_BOULDER_COORD,
        region: 'NOAA SWPC / Magnetosphere',
        shardId: 'rt-space-weather-l1-l2',
        rid: `ri.ontology.yataverse.space-weather.${obs.id}`,
        tableName: 'realtime_events',
        sqlPreview: `SELECT id, title, category, occurred_at, provenance\nFROM realtime_events\nWHERE id = '${safeId}';`,
        summary: `noaa-swpc: ${kpLabel} · ${windLabel}`,
        hubId: 'new-york',
      };
    }
  }
  if (feedId === 'celestrak-stations') {
    const stations = feedObjects
      .filter((o) => o.type === ':realtime/OrbitalStation')
      .sort((a, b) => {
        const ap = a.noradCatId === 25544 ? 0 : 1;
        const bp = b.noradCatId === 25544 ? 0 : 1;
        return ap - bp;
      });
    const top = stations[0];
    if (top) {
      const hub = REALTIME_HUB_BY_ID.get(top.nearestHubId) ?? findNearestHub(top.lat, top.lon).hub;
      const safeId = escapeSqlLiteral(top.id);
      return {
        coord: { lat: top.lat, lon: top.lon },
        region: `${top.name} (LEO)`,
        shardId: 'rt-orbital-gp',
        rid: `ri.ontology.yataverse.station.${top.id}`,
        tableName: 'realtime_stations',
        sqlPreview: `SELECT id, name, norad_cat_id, altitude_km, velocity_km_s, lat, lon, provenance\nFROM realtime_stations\nWHERE id = '${safeId}';`,
        summary: `celestrak-stations: ${stations.length} tracked (${top.name})`,
        hubId: hub.id,
      };
    }
  }

  const fallbackHub = COLLECTOR_HUB_COORDS[feedId] ?? COLLECTOR_HUB_COORDS['commit-dag']!;
  return {
    coord: fallbackHub.coord,
    region: feedId,
    shardId: `rt-${feedId}`,
    rid: `ri.ontology.yataverse.realtime.${feedId}`,
    tableName: 'realtime_events',
    sqlPreview: `SELECT id, title, provenance\nFROM realtime_events\nWHERE id LIKE '${escapeSqlLiteral(feedId)}%' LIMIT 10;`,
    summary: `${feedId}: ${feedObjects.length} records`,
    hubId: fallbackHub.id,
  };
}

function buildReplayCheckpoints(
  snapshot: RealtimeTelemetrySnapshot | null,
  entries: readonly ActivityLedgerEntry[],
  nowMs: number,
  windowMin: number,
): ActivityReplayCheckpoint[] {
  const stepCount = 6;
  const stepMin = Math.max(15, Math.floor(windowMin / stepCount));
  const objects = snapshot?.objects ?? [];
  const headSeq = deriveSeqFromMs(nowMs);
  const checkpoints: ActivityReplayCheckpoint[] = [];

  for (let i = stepCount; i >= 0; i -= 1) {
    const offsetMin = -Math.min(windowMin, i * stepMin);
    const bucketEndMs = nowMs + offsetMin * 60_000;
    const bucketStartMs = i === stepCount ? nowMs - windowMin * 60_000 : bucketEndMs - stepMin * 60_000;
    const iso = new Date(bucketEndMs).toISOString();

    let objCountAtTime = 0;
    let addedInBucket = 0;
    for (const o of objects) {
      const ts = getObjectTimestampMs(o);
      if (ts === null) continue;
      if (ts <= bucketEndMs) objCountAtTime += 1;
      if (ts > bucketStartMs && ts <= bucketEndMs) addedInBucket += 1;
    }

    const activeEntryIds = entries
      .filter((e) => {
        const ms = parseUtcTimestampMs(e.observedAt);
        return i === 0 || (ms !== null && ms <= bucketEndMs) || e.provenance === 'pinned-fallback';
      })
      .map((e) => e.entryId);

    const hasObservedAtTime = entries.some((e) => {
      if (e.provenance === 'pinned-fallback') return false;
      const ms = parseUtcTimestampMs(e.observedAt);
      return ms !== null && ms <= bucketEndMs;
    });

    const seq = Math.max(1, headSeq + offsetMin);
    const digest = fnv1aHex(`${iso}|${objCountAtTime}|${activeEntryIds.join(',')}`);
    const head = `cp-${digest}`;
    checkpoints.push({
      checkpointId: i === 0 ? 'cp-now' : `cp-${Math.abs(offsetMin)}m`,
      observedAt: iso,
      offsetMin,
      commitHead: head,
      etag: `W/"${head}"`,
      commitSeq: seq,
      entryCount: activeEntryIds.length,
      objectCount: objCountAtTime,
      addedCount: addedInBucket,
      updatedCount: Math.max(0, objCountAtTime - addedInBucket),
      provenance: hasObservedAtTime ? 'observed' : 'pinned-fallback',
      entryIds: activeEntryIds,
    });
  }

  return checkpoints;
}

export function buildActivityLedgerResponse(opts: {
  readonly realtimeSnapshot: RealtimeTelemetrySnapshot | null;
  readonly dynamicInput: ActivityLedgerDynamicInput | null;
  readonly scale: ActivityLedgerScaleFilter;
  readonly windowMin: number;
  readonly nowMs: number;
  readonly botHealth?: ActivityBotHealthSummary;
}): ActivityLedgerResponse {
  const { realtimeSnapshot, dynamicInput, scale, windowMin, nowMs, botHealth } = opts;
  const generatedAt = new Date(nowMs).toISOString();
  const baseSeq = deriveSeqFromMs(nowMs);
  const includeRealtime = scale === 'all' || scale === 'L0' || scale === 'L1' || scale === 'L2';
  const includeTokyo = scale === 'all' || scale === 'tokyo' || scale === 'sub-earth' || scale === 'L0';

  const entries: ActivityLedgerEntry[] = [];
  let runningParent: string | null = realtimeSnapshot?.pinnedFallbackCid ?? null;

  if (includeRealtime && realtimeSnapshot) {
    const rtObjects = realtimeSnapshot.objects;
    const rtVersion = realtimeSnapshot.snapshotVersion ?? `rt-${fnv1aHex(generatedAt)}`;

    // Emit live/fallback feed entries in chronological order (oldest first for parent chaining).
    const orderedSources = [...realtimeSnapshot.sources].sort((a, b) => {
      const am = parseUtcTimestampMs(a.observedAt) ?? 0;
      const bm = parseUtcTimestampMs(b.observedAt) ?? 0;
      return am - bm;
    });

    for (let i = 0; i < orderedSources.length; i += 1) {
      const src = orderedSources[i]!;
      if (src.status === 'unavailable' && src.objectCount === 0) continue;
      if (scale === 'L1' && src.feedId !== 'noaa-swpc' && src.feedId !== 'celestrak-stations') continue;
      if (scale === 'L2' && src.feedId !== 'noaa-swpc') continue;

      const rep = pickRepresentativeTarget(src.feedId, rtObjects);
      const hubInfo = COLLECTOR_HUB_COORDS[src.feedId] ?? COLLECTOR_HUB_COORDS['commit-dag']!;
      const delta = computeFeedEntryDelta(src, rtObjects, nowMs);
      const obsAt = src.observedAt ?? realtimeSnapshot.observedAt ?? generatedAt;
      const commitHash = fnv1aHex(`${rtVersion}|${src.feedId}|${src.status}|${src.objectCount}|${obsAt}`);
      const commitHead = src.status === 'pinned-fallback'
        ? `fb-${commitHash}`
        : `rt-${commitHash}`;
      const prov: ActivityLedgerProvenance = src.status === 'pinned-fallback' ? 'pinned-fallback' : 'observed';
      const entrySeq = Math.max(1, baseSeq - (orderedSources.length - i));
      const summary = src.status === 'pinned-fallback'
        ? `${rep.summary} · pinned-fallback`
        : rep.summary;

      entries.push({
        entryId: `act-${src.feedId}-${commitHash.slice(0, 6)}`,
        actor: src.feedId,
        role: 'ingest',
        scale: src.feedId === 'noaa-swpc' ? 'L2' : src.feedId === 'celestrak-stations' ? 'L1' : 'L0',
        region: rep.region,
        shardId: rep.shardId,
        hubId: hubInfo.id,
        hubCoord: hubInfo.coord,
        targetCoord: rep.coord,
        commitHead,
        parentCommitHead: runningParent,
        etag: `W/"${commitHead}"`,
        commitSeq: entrySeq,
        delta,
        observedAt: obsAt,
        provenance: prov,
        sqlPreview: rep.sqlPreview,
        rid: rep.rid,
        tableName: rep.tableName,
        summary,
        epistemicStatus: 'observed',
        feedId: src.feedId,
      });
      runningParent = commitHead;
    }

    // Add real snapshot commit-DAG head record linking all active feeds
    const headCid = `dag-${fnv1aHex(`${rtVersion}|${runningParent ?? ''}|${realtimeSnapshot.objectCount}`)}`;
    entries.push({
      entryId: `act-commit-dag-${headCid.slice(-6)}`,
      actor: 'yataverse-commit-dag',
      role: 'commit',
      scale: 'L0',
      region: 'Global Snapshot Head',
      shardId: 'ontology-realtime-head',
      hubId: 'tokyo',
      hubCoord: { lat: 35.5497, lon: 139.787 },
      targetCoord: { lat: 37.6198, lon: -122.3748 },
      commitHead: rtVersion,
      parentCommitHead: runningParent,
      etag: `W/"${rtVersion}"`,
      commitSeq: baseSeq,
      delta: {
        added: entries.reduce((acc, e) => acc + (e.provenance === 'observed' ? e.delta.added : 0), 0),
        updated: entries.reduce((acc, e) => acc + e.delta.updated, 0),
      },
      observedAt: realtimeSnapshot.liveObservedAt ?? realtimeSnapshot.observedAt ?? generatedAt,
      provenance: realtimeSnapshot.liveFeedCount > 0 ? 'bot-commit' : 'pinned-fallback',
      sqlPreview: `SELECT id, title, provenance\nFROM realtime_events\nLIMIT 20;`,
      rid: `ri.ontology.yataverse.commit.${rtVersion}`,
      tableName: 'realtime_events',
      summary: `snapshot HEAD: ${realtimeSnapshot.liveFeedCount} live / ${realtimeSnapshot.fallbackFeedCount} fallback (${realtimeSnapshot.objectCount} obj)`,
      epistemicStatus: 'observed',
      feedId: 'commit-dag',
    });
    runningParent = rtVersion;
  }

  if (includeTokyo) {
    const dynObsAt = dynamicInput?.observedAt ?? SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.observedAt;
    const dynVersion = dynamicInput?.snapshotVersion
      ?? `dyn-${fnv1aHex(`${dynObsAt}|${SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid}`)}`;
    const isDynLive = dynamicInput?.freshness === 'live-jma-edge';
    const kMin = Math.max(
      ACTIVITY_LEDGER_MIN_K_ANONYMITY,
      dynamicInput?.kAnonymityMin ?? ACTIVITY_LEDGER_MIN_K_ANONYMITY,
    );
    const weatherRid = dynamicInput?.weatherRid ?? 'ri.ontology.yataverse.sub-earth.weather-jma-tokyo-44132';
    const safeRid = escapeSqlLiteral(weatherRid);
    const tempPart = typeof dynamicInput?.weatherTempC === 'number' ? `${dynamicInput.weatherTempC.toFixed(1)}°C` : 'AMeDAS 44132';
    const totalDynObjects =
      (dynamicInput?.humanFlowMeshCount ?? 4)
      + (dynamicInput?.stationRidershipCount ?? 3)
      + (dynamicInput?.trafficLinkCount ?? 10)
      + 1;

    entries.push({
      entryId: `act-jma-edge-tokyo-${dynVersion.slice(-6)}`,
      actor: 'jma-edge-tokyo',
      role: isDynLive ? 'ingest' : 'verify',
      scale: 'sub-earth',
      region: '東京駅・丸の内 (14-band)',
      shardId: 'jp-tokyo-marunouchi',
      hubId: 'tokyo',
      hubCoord: { lat: 35.5497, lon: 139.787 },
      targetCoord: TOKYO_STATION_COORD,
      commitHead: dynVersion,
      parentCommitHead: runningParent,
      etag: `W/"${dynVersion}"`,
      commitSeq: baseSeq,
      delta: isDynLive ? { added: 1, updated: Math.max(0, totalDynObjects - 1) } : { added: 0, updated: totalDynObjects },
      observedAt: dynObsAt,
      provenance: isDynLive ? 'observed' : 'pinned-fallback',
      sqlPreview: `SELECT rid, station_id, temp_c, wind_speed_ms, precipitation_mm_h, freshness\nFROM jma_weather_observations\nWHERE rid = '${safeRid}';`,
      rid: weatherRid,
      tableName: 'jma_weather_observations',
      summary: isDynLive
        ? `jma-edge-tokyo: ${tempPart} · 東京駅 14-band (k≥${kMin})`
        : `jma-edge-tokyo: pinned-fallback · 東京駅 14-band (k≥${kMin})`,
      epistemicStatus: 'observed',
      feedId: 'jma-edge-tokyo',
      kAnonymityMin: kMin,
    });
    runningParent = dynVersion;
  }

  // Sort newest first for display in Notebook [03] while preserving parentCommitHead chain.
  const sortedEntries = [...entries]
    .sort((a, b) => {
      const am = parseUtcTimestampMs(a.observedAt) ?? 0;
      const bm = parseUtcTimestampMs(b.observedAt) ?? 0;
      if (bm !== am) return bm - am;
      return b.commitSeq - a.commitSeq;
    })
    .slice(0, ACTIVITY_LEDGER_MAX_ENTRIES);

  const headEntry = sortedEntries[0] ?? null;
  const ledgerDigest = fnv1aHex(
    `${scale}|${windowMin}|${sortedEntries.map((e) => `${e.entryId}:${e.commitHead}:${e.provenance}:${e.delta.added}:${e.delta.updated}`).join(',')}`,
  );
  const snapshotVersion = `act-${ledgerDigest}${realtimeSnapshot?.snapshotVersion?.slice(-8) ?? '00000000'}`;
  const etag = `W/"${snapshotVersion}"`;

  const dagNodes: ActivityCommitDagNode[] = sortedEntries.map((e) => ({
    commitHead: e.commitHead,
    parentCommitHead: e.parentCommitHead,
    commitSeq: e.commitSeq,
    actor: e.actor,
    shardId: e.shardId,
    observedAt: e.observedAt,
    provenance: e.provenance,
  }));

  const checkpoints = buildReplayCheckpoints(realtimeSnapshot, sortedEntries, nowMs, windowMin);

  const observedCount = sortedEntries.filter((e) => e.provenance === 'observed').length;
  const fallbackCount = sortedEntries.filter((e) => e.provenance === 'pinned-fallback').length;
  const botCommitCount = sortedEntries.filter((e) => e.provenance === 'bot-commit').length;
  const liveFeedCount = realtimeSnapshot?.liveFeedCount ?? (dynamicInput?.freshness === 'live-jma-edge' ? 1 : 0);
  const fallbackFeedCount = realtimeSnapshot?.fallbackFeedCount ?? (dynamicInput?.freshness === 'pinned-ipfs-fallback' ? 1 : 0);
  const unavailableFeedCount = realtimeSnapshot?.unavailableFeedCount ?? 0;
  const isStale = realtimeSnapshot
    ? realtimeSnapshot.isStale
    : (liveFeedCount === 0 && (nowMs - (parseUtcTimestampMs(dynamicInput?.observedAt ?? '') ?? 0)) > REALTIME_MAX_STALE_SEC * 1000);

  return {
    ok: true,
    schema: ACTIVITY_LEDGER_SCHEMA,
    scale,
    windowMin,
    generatedAt,
    head: {
      cid: headEntry?.commitHead ?? snapshotVersion,
      etag,
      seq: headEntry?.commitSeq ?? baseSeq,
      snapshotVersion,
      parentHead: headEntry?.parentCommitHead ?? null,
    },
    freshness: {
      mode: realtimeSnapshot?.freshness ?? 'pinned-ipfs-fallback',
      liveFeedCount,
      fallbackFeedCount,
      unavailableFeedCount,
      isStale,
    },
    summary: {
      entryCount: sortedEntries.length,
      observedCount,
      fallbackCount,
      botCommitCount,
      activeCollectorCount: new Set(sortedEntries.filter((e) => e.provenance !== 'pinned-fallback').map((e) => e.actor)).size,
      ...(botHealth ? { botHealth } : {}),
    },
    r2Used: false,
    piiExcluded: true,
    durableObjectsUsed: false,
    externalBrowserHostsRequired: Object.freeze([] as const),
    entries: sortedEntries,
    checkpoints,
    commitDag: {
      headCid: headEntry?.commitHead ?? snapshotVersion,
      parentCid: headEntry?.parentCommitHead ?? null,
      depth: dagNodes.length,
      nodes: dagNodes,
    },
    horizon: createDisabledHorizonSlot(),
  };
}
