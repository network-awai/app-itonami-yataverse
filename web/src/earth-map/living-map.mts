// AWAI-5239: Pure Living Map Phase 1 engine — per-feed freshness matrix, fallback track
// separation, stateless snapshot diffing, calm Sumi/Vermilion ink-ripple expansion,
// Tokyo Station k>=15 flow animation vectors, and point-click Ontology SQL delta cell builder.
// Pure browser-safe TypeScript: zero node:* imports, zero DOM globals, zero external hosts.
import {
  REALTIME_FEED_IDS,
  REALTIME_MAX_STALE_SEC,
  computeFreshnessMetadata,
  type RealtimeFeedId,
  type RealtimeFeedProvenance,
  type RealtimeOntologyObject,
  type RealtimeSourceStatus,
} from '../../../ontology/realtime/realtime-telemetry-ontology.mts';
import {
  HUMAN_FLOW_K_ANONYMITY_MIN,
  type HumanFlowMeshCell,
  type JmaTokyoWeatherObservation,
  type RoadLinkTelemetry,
  type StationRidershipFlow,
} from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import type { LoadedRealtimeTelemetry } from './realtime-telemetry-loader.mts';
import type { DynamicSnapshotApiResponse } from './dynamic-mobility-loader.mts';
import type {
  ActivityLedgerEntry,
  ActivityLedgerResponse,
  ActivityReplayCheckpoint,
} from '../../../ontology/realtime/activity-ledger-ontology.mts';
import type {
  LivingBotIngestArc,
  LivingBotStreamHook,
  LivingCommitLedgerEntry,
} from './living-map-contracts.mts';

export const LIVING_RIPPLE_DURATION_MS = 2800 as const;
export const LIVING_RIPPLE_MAX_ACTIVE = 48 as const;

export const TOKYO_TRAFFIC_LINK_POLYLINES: Readonly<Record<string, ReadonlyArray<readonly [number, number]>>> = Object.freeze({
  'traffic-sotobori-nb': [[139.7662, 35.6746], [139.7676, 35.6780], [139.7690, 35.6810], [139.7703, 35.6840], [139.7717, 35.6876]],
  'traffic-sotobori-sb': [[139.7712, 35.6876], [139.7698, 35.6840], [139.7685, 35.6810], [139.7671, 35.6780], [139.7657, 35.6746]],
  'traffic-gyoko': [[139.7595, 35.68195], [139.7618, 35.68165], [139.7639, 35.68135], [139.76494, 35.68124]],
  'traffic-eitai': [[139.7568, 35.6861], [139.7625, 35.6849], [139.7664, 35.6842], [139.7708, 35.6832], [139.7755, 35.6821]],
  'traffic-yaesu': [[139.7681, 35.6806], [139.7702, 35.6800], [139.7728, 35.6793], [139.7756, 35.6786]],
  'traffic-naka-dori': [[139.7606, 35.6752], [139.7617, 35.6781], [139.7628, 35.6811], [139.7638, 35.6841], [139.7646, 35.6865]],
  'traffic-uchibori': [[139.7574, 35.6752], [139.7586, 35.6792], [139.7598, 35.6832], [139.7606, 35.6872]],
  'traffic-harumi': [[139.7582, 35.6752], [139.7622, 35.6736], [139.7664, 35.6720], [139.7702, 35.6705]],
  'traffic-chuo': [[139.7712, 35.6755], [139.7724, 35.6790], [139.7736, 35.6824], [139.7745, 35.6848]],
  'traffic-kajibashi': [[139.7620, 35.6781], [139.7652, 35.6774], [139.7680, 35.6768], [139.7718, 35.6760]],
});

export const TOKYO_STATION_RIDERSHIP_CORRIDORS: Readonly<Record<string, {
  readonly directionLabel: string;
  readonly coords: ReadonlyArray<readonly [number, number]>;
}>> = Object.freeze({
  'ridership-jr-tokyo': {
    directionLabel: 'JR 在来線 南北軸',
    coords: [[139.7663, 35.6752], [139.7669, 35.6795], [139.7673, 35.6815], [139.7680, 35.6852], [139.7691, 35.6884]],
  },
  'ridership-shinkansen-tokyo': {
    directionLabel: '東海道新幹線 八重洲軸',
    coords: [[139.7644, 35.6750], [139.7673, 35.6788], [139.7685, 35.6816], [139.7696, 35.6846], [139.7710, 35.6882]],
  },
  'ridership-metro-tokyo': {
    directionLabel: '丸ノ内線 地下東西連絡軸',
    coords: [[139.7604, 35.6820], [139.7627, 35.6816], [139.7652, 35.6813], [139.7678, 35.6811], [139.7706, 35.6813]],
  },
});

const FEED_SHORT_LABELS: Readonly<Record<RealtimeFeedId, string>> = Object.freeze({
  'usgs-earthquakes': 'usgs-earthquakes',
  'nasa-eonet': 'nasa-eonet',
  'noaa-swpc': 'noaa-swpc',
  'celestrak-stations': 'celestrak-stations',
});

// ── 1. Per-Feed Freshness & Fallback Visual Helpers ──

export interface RealtimeFeedFreshnessRow {
  readonly feedId: RealtimeFeedId;
  readonly shortLabel: string;
  readonly status: 'live' | 'pinned-fallback' | 'unavailable';
  readonly provenance: RealtimeFeedProvenance;
  readonly objectCount: number;
  readonly observedAt: string | null;
  readonly ageSec: number | null;
  readonly ageLabel: string;
  readonly isStale: boolean;
  readonly note: string | null;
}

export function formatCompactAgeSec(ageSec: number | null | undefined): string {
  if (typeof ageSec !== 'number' || !Number.isFinite(ageSec) || ageSec < 0) return '—';
  if (ageSec < 60) return `${Math.floor(ageSec)}s`;
  if (ageSec < 3600) return `${Math.floor(ageSec / 60)}m`;
  if (ageSec < 86400) return `${Math.floor(ageSec / 3600)}h`;
  return `${Math.floor(ageSec / 86400)}d`;
}

export function isFeedFallback(
  sources: readonly RealtimeSourceStatus[],
  feedId: RealtimeFeedId,
): boolean {
  const found = sources.find((s) => s.feedId === feedId);
  return found?.status === 'pinned-fallback';
}

export function resolveFeedProvenance(
  sources: readonly RealtimeSourceStatus[],
  feedId: RealtimeFeedId,
): RealtimeFeedProvenance {
  const found = sources.find((s) => s.feedId === feedId);
  if (!found) return 'unavailable';
  if (found.provenance) return found.provenance;
  if (found.status === 'live') return 'observed';
  if (found.status === 'pinned-fallback') return 'pinned-fallback';
  return 'unavailable';
}

export function extractRealtimeFeedFreshnessRows(
  sources: readonly RealtimeSourceStatus[],
  nowMs: number,
  maxStaleSec = REALTIME_MAX_STALE_SEC,
): RealtimeFeedFreshnessRow[] {
  const byId = new Map<RealtimeFeedId, RealtimeSourceStatus>();
  for (const s of sources) byId.set(s.feedId, s);
  const rows: RealtimeFeedFreshnessRow[] = [];
  for (const feedId of REALTIME_FEED_IDS) {
    const s = byId.get(feedId);
    if (!s) continue;
    const provenance: RealtimeFeedProvenance = s.provenance
      ?? (s.status === 'live' ? 'observed' : s.status === 'pinned-fallback' ? 'pinned-fallback' : 'unavailable');
    let ageSec: number | null = typeof s.ageSec === 'number' && Number.isFinite(s.ageSec) ? s.ageSec : null;
    let isStale = typeof s.isStale === 'boolean' ? s.isStale : s.status !== 'live';
    if (ageSec === null && s.observedAt) {
      const fm = computeFreshnessMetadata(s.observedAt, nowMs, maxStaleSec);
      ageSec = fm.ageSec;
      isStale = s.status !== 'live' || fm.isStale;
    }
    rows.push({
      feedId,
      shortLabel: FEED_SHORT_LABELS[feedId],
      status: s.status,
      provenance,
      objectCount: s.objectCount,
      observedAt: s.observedAt,
      ageSec,
      ageLabel: s.status === 'pinned-fallback'
        ? `IPFS ${formatCompactAgeSec(ageSec)}`
        : s.status === 'unavailable'
          ? 'N/A'
          : formatCompactAgeSec(ageSec),
      isStale,
      note: s.note,
    });
  }
  return rows;
}

/**
 * Split a continuous polyline into crisp dotted/dashed pairs for PathLayer rendering
 * so pinned-fallback orbital tracks visually separate from solid live tracks.
 */
export function buildDottedTrackSegments<T extends [number, number] | [number, number, number]>(
  path: ReadonlyArray<T>,
  stride = 2,
): Array<Array<T>> {
  const safeStride = Math.max(2, Math.floor(stride));
  const out: Array<Array<T>> = [];
  if (path.length < 2) return out;
  for (let i = 0; i < path.length - 1; i += safeStride) {
    const a = path[i]!;
    const b = path[i + 1]!;
    if (Array.isArray(a) && Array.isArray(b)) {
      const mid = a.length === 3 && b.length === 3
        ? ([a[0] + (b[0] - a[0]) * 0.58, a[1] + (b[1] - a[1]) * 0.58, a[2] + (b[2] - a[2]) * 0.58] as T)
        : ([a[0] + (b[0] - a[0]) * 0.58, a[1] + (b[1] - a[1]) * 0.58] as T);
      out.push([a, mid]);
    }
  }
  return out;
}

// ── 2. Lightweight Snapshot Diff & Calm Ink-Ripple State ──

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function cleanEtag(etag: string | null | undefined): string | null {
  if (!etag) return null;
  const cleaned = etag.replace(/^W\//, '').replace(/^"|"$/g, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function computeClientSnapshotHead(opts: {
  readonly etag?: string | null;
  readonly snapshotVersion?: string | null;
  readonly pinnedFallbackCid?: string | null;
  readonly observedAt?: string | null;
  readonly ids: readonly string[];
}): string {
  if (opts.snapshotVersion && opts.snapshotVersion.trim().length > 0) {
    return opts.snapshotVersion.trim();
  }
  const tag = cleanEtag(opts.etag);
  if (tag) return tag;
  const cidTail = opts.pinnedFallbackCid ? opts.pinnedFallbackCid.slice(-4) : '0000';
  const digest = fnv1aHex(`${opts.observedAt ?? ''}|${opts.ids.slice().sort().join(',')}`);
  return `snap-${digest.slice(0, 8)}-${cidTail}`;
}

export function formatShortHeadChip(head: string | null | undefined): string {
  if (!head) return '—';
  if (head.length <= 14) return head;
  return `${head.slice(0, 6)}…${head.slice(-4)}`;
}

function realtimeObjectFingerprint(obj: RealtimeOntologyObject): string {
  if (obj.type === ':realtime/SeismicEvent') {
    return `${obj.magnitude}|${obj.occurredAt}|${obj.lat}|${obj.lon}|${obj.alertLevel ?? ''}|${obj.depthKm ?? ''}`;
  }
  if (obj.type === ':realtime/EarthEvent') {
    return `${obj.eventDate}|${obj.lat}|${obj.lon}|${obj.magnitudeValue ?? ''}|${obj.categoryId}`;
  }
  if (obj.type === ':realtime/OrbitalStation') {
    return `${obj.epoch}|${obj.lat}|${obj.lon}|${obj.altitudeKm}`;
  }
  return `${obj.observedAt}|${obj.kpIndex ?? ''}|${obj.solarWindSpeedKmS ?? ''}|${obj.xrayClass ?? ''}`;
}

function realtimeObjectCoords(obj: RealtimeOntologyObject): { lat: number; lon: number } | null {
  if (obj.type === ':realtime/SpaceWeatherObservation') return null;
  return { lat: obj.lat, lon: obj.lon };
}

export interface LivingRippleEvent {
  readonly id: string;
  readonly rid: string;
  readonly lon: number;
  readonly lat: number;
  readonly kind: 'added' | 'updated';
  readonly sourceFeed: RealtimeFeedId;
  readonly provenance: RealtimeFeedProvenance;
  readonly maxRadiusPx: number;
  readonly bornAtMs: number;
}

export interface ActiveInkRippleFrame {
  readonly id: string;
  readonly rid: string;
  readonly lon: number;
  readonly lat: number;
  readonly kind: 'added' | 'updated';
  readonly radiusPx: number;
  readonly alpha: number;
}

export interface RealtimeSnapshotDiffResult {
  readonly initialLoad: boolean;
  readonly changed: boolean;
  readonly addedIds: readonly string[];
  readonly updatedIds: readonly string[];
  readonly removedIds: readonly string[];
  readonly changedFeedIds: readonly RealtimeFeedId[];
  readonly previousHead: string | null;
  readonly currentHead: string;
  readonly ripples: readonly LivingRippleEvent[];
}

export function diffRealtimeSnapshots(
  prev: LoadedRealtimeTelemetry | null,
  next: LoadedRealtimeTelemetry,
  nowMs: number,
): RealtimeSnapshotDiffResult {
  const nextObjects = next.snapshot?.objects ?? [];
  const currentHead = computeClientSnapshotHead({
    etag: next.etag,
    snapshotVersion: next.snapshotVersion,
    pinnedFallbackCid: next.pinnedFallbackCid,
    observedAt: next.liveObservedAt ?? next.observedAt,
    ids: nextObjects.map((o) => `${o.id}:${realtimeObjectFingerprint(o)}`),
  });

  if (!prev) {
    return {
      initialLoad: true,
      changed: false,
      addedIds: [],
      updatedIds: [],
      removedIds: [],
      changedFeedIds: [],
      previousHead: null,
      currentHead,
      ripples: [],
    };
  }

  const prevObjects = prev.snapshot?.objects ?? [];
  const previousHead = computeClientSnapshotHead({
    etag: prev.etag,
    snapshotVersion: prev.snapshotVersion,
    pinnedFallbackCid: prev.pinnedFallbackCid,
    observedAt: prev.liveObservedAt ?? prev.observedAt,
    ids: prevObjects.map((o) => `${o.id}:${realtimeObjectFingerprint(o)}`),
  });

  if (
    previousHead === currentHead
    && prev.observedAt === next.observedAt
    && prev.objectCount === next.objectCount
  ) {
    return {
      initialLoad: false,
      changed: false,
      addedIds: [],
      updatedIds: [],
      removedIds: [],
      changedFeedIds: [],
      previousHead,
      currentHead,
      ripples: [],
    };
  }

  const prevMap = new Map<string, string>();
  for (const o of prevObjects) prevMap.set(o.id, realtimeObjectFingerprint(o));

  const nextIds = new Set<string>();
  const addedIds: string[] = [];
  const updatedIds: string[] = [];
  const changedFeeds = new Set<RealtimeFeedId>();
  const ripples: LivingRippleEvent[] = [];

  for (const o of nextObjects) {
    nextIds.add(o.id);
    const fp = realtimeObjectFingerprint(o);
    const oldFp = prevMap.get(o.id);
    const provenance = resolveFeedProvenance(next.sources, o.sourceFeed);
    if (oldFp === undefined) {
      addedIds.push(o.id);
      changedFeeds.add(o.sourceFeed);
      const c = realtimeObjectCoords(o);
      if (c && ripples.length < LIVING_RIPPLE_MAX_ACTIVE) {
        const magBoost = o.type === ':realtime/SeismicEvent' ? Math.min(20, o.magnitude * 3.2) : 8;
        ripples.push({
          id: `rp-${nowMs}-${o.id}`,
          rid: `ri.ontology.yataverse.${o.type === ':realtime/SeismicEvent' ? 'seismic' : o.type === ':realtime/EarthEvent' ? 'eonet' : 'station'}.${o.id}`,
          lon: c.lon,
          lat: c.lat,
          kind: 'added',
          sourceFeed: o.sourceFeed,
          provenance,
          maxRadiusPx: Math.round(28 + magBoost),
          bornAtMs: nowMs,
        });
      }
    } else if (oldFp !== fp) {
      updatedIds.push(o.id);
      changedFeeds.add(o.sourceFeed);
      const c = realtimeObjectCoords(o);
      if (c && ripples.length < LIVING_RIPPLE_MAX_ACTIVE) {
        ripples.push({
          id: `rp-${nowMs}-${o.id}`,
          rid: `ri.ontology.yataverse.${o.type === ':realtime/SeismicEvent' ? 'seismic' : o.type === ':realtime/EarthEvent' ? 'eonet' : 'station'}.${o.id}`,
          lon: c.lon,
          lat: c.lat,
          kind: 'updated',
          sourceFeed: o.sourceFeed,
          provenance,
          maxRadiusPx: 26,
          bornAtMs: nowMs,
        });
      }
    }
  }

  const removedIds: string[] = [];
  for (const o of prevObjects) {
    if (!nextIds.has(o.id)) {
      removedIds.push(o.id);
      changedFeeds.add(o.sourceFeed);
    }
  }

  return {
    initialLoad: false,
    changed: addedIds.length > 0 || updatedIds.length > 0 || removedIds.length > 0,
    addedIds,
    updatedIds,
    removedIds,
    changedFeedIds: [...changedFeeds],
    previousHead,
    currentHead,
    ripples,
  };
}

export interface DynamicSnapshotDiffResult {
  readonly initialLoad: boolean;
  readonly changed: boolean;
  readonly addedCount: number;
  readonly updatedCount: number;
  readonly previousHead: string | null;
  readonly currentHead: string;
}

function collectDynamicFingerprints(snap: DynamicSnapshotApiResponse): Map<string, string> {
  const m = new Map<string, string>();
  if (snap.weather) {
    m.set(snap.weather.rid, `${snap.weather.observedAt}|${snap.weather.tempC ?? ''}|${snap.weather.windSpeedMs ?? ''}|${snap.weather.windDirection16 ?? ''}|${snap.weather.precipitationMmH ?? ''}`);
  }
  for (const h of snap.humanFlowMeshes ?? []) {
    m.set(h.rid, `${h.aggregateCount}|${h.densityPerSqM}|${h.undergroundSharePct}`);
  }
  for (const r of snap.stationRidershipFlows ?? []) {
    m.set(r.rid, `${r.dailyPassengersEstimate}|${r.peakHourSharePct}`);
  }
  for (const t of snap.trafficLinks ?? []) {
    m.set(t.rid, `${t.volumeVehPerHour}|${t.avgSpeedKmH}|${t.congestionIndex}|${t.laneClosureActive}`);
  }
  for (const v of snap.vehicles ?? []) {
    m.set(v.rid, `${v.lat}|${v.lon}|${v.speedKmH}`);
  }
  return m;
}

export function diffDynamicSnapshots(
  prev: DynamicSnapshotApiResponse | null,
  next: DynamicSnapshotApiResponse,
  _nowMs: number,
): DynamicSnapshotDiffResult {
  const nextFp = collectDynamicFingerprints(next);
  const currentHead = computeClientSnapshotHead({
    etag: next.etag,
    snapshotVersion: next.snapshotVersion,
    pinnedFallbackCid: next.pinnedFallbackCid,
    observedAt: next.observedAt,
    ids: [...nextFp.entries()].map(([k, v]) => `${k}:${v}`),
  });
  if (!prev) {
    return {
      initialLoad: true,
      changed: false,
      addedCount: 0,
      updatedCount: 0,
      previousHead: null,
      currentHead,
    };
  }
  const prevFp = collectDynamicFingerprints(prev);
  const previousHead = computeClientSnapshotHead({
    etag: prev.etag,
    snapshotVersion: prev.snapshotVersion,
    pinnedFallbackCid: prev.pinnedFallbackCid,
    observedAt: prev.observedAt,
    ids: [...prevFp.entries()].map(([k, v]) => `${k}:${v}`),
  });
  if (previousHead === currentHead && prev.observedAt === next.observedAt) {
    return {
      initialLoad: false,
      changed: false,
      addedCount: 0,
      updatedCount: 0,
      previousHead,
      currentHead,
    };
  }
  let addedCount = 0;
  let updatedCount = 0;
  for (const [k, v] of nextFp.entries()) {
    const old = prevFp.get(k);
    if (old === undefined) addedCount += 1;
    else if (old !== v) updatedCount += 1;
  }
  return {
    initialLoad: false,
    changed: addedCount > 0 || updatedCount > 0,
    addedCount,
    updatedCount,
    previousHead,
    currentHead,
  };
}

export function evaluateActiveInkRipples(
  ripples: readonly LivingRippleEvent[],
  nowMs: number,
  durationMs = LIVING_RIPPLE_DURATION_MS,
): ActiveInkRippleFrame[] {
  const out: ActiveInkRippleFrame[] = [];
  for (const rp of ripples) {
    const elapsed = nowMs - rp.bornAtMs;
    if (elapsed < 0 || elapsed >= durationMs) continue;
    const k = elapsed / durationMs;
    const ease = 1 - Math.pow(1 - k, 3);
    out.push({
      id: rp.id,
      rid: rp.rid,
      lon: rp.lon,
      lat: rp.lat,
      kind: rp.kind,
      radiusPx: Math.round((4 + ease * rp.maxRadiusPx) * 10) / 10,
      alpha: Math.max(0, Math.min(255, Math.round((1 - k) * 205))),
    });
  }
  return out;
}

// ── 3. Sub-Earth Tokyo Station Flow Animation Calculators (strict k >= 15) ──

export interface TokyoFlowDot {
  readonly id: string;
  readonly rid: string;
  readonly label: string;
  readonly kind: 'traffic' | 'ridership';
  readonly lon: number;
  readonly lat: number;
  readonly alt: number;
  readonly colorKey: 'calm' | 'moderate' | 'congested' | 'rail' | 'shinkansen' | 'metro';
  readonly kAnonymityMin?: number;
  readonly metricLabel: string;
}

export interface TokyoRidershipCorridor {
  readonly rid: string;
  readonly stationNameJa: string;
  readonly directionLabel: string;
  readonly path: ReadonlyArray<readonly [number, number, number]>;
  readonly dailyPassengersEstimate: number;
  readonly peakHourSharePct: number;
  readonly kAnonymityMin: number;
  readonly colorKey: 'rail' | 'shinkansen' | 'metro';
}

export interface TokyoHumanFlowBreathRing {
  readonly rid: string;
  readonly districtJa: string;
  readonly lon: number;
  readonly lat: number;
  readonly radiusM: number;
  readonly alpha: number;
  readonly kAnonymityMin: number;
}

export interface JmaWindVectorSegment {
  readonly id: string;
  readonly path: ReadonlyArray<readonly [number, number, number]>;
}

function samplePolyline(
  coords: ReadonlyArray<readonly [number, number]>,
  tRaw: number,
): readonly [number, number] {
  if (coords.length === 0) return [139.7668, 35.6810];
  if (coords.length === 1) return coords[0]!;
  const t = ((tRaw % 1) + 1) % 1;
  const segCount = coords.length - 1;
  const scaled = t * segCount;
  const idx = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - idx;
  const a = coords[idx]!;
  const b = coords[idx + 1]!;
  return [
    a[0] + (b[0] - a[0]) * localT,
    a[1] + (b[1] - a[1]) * localT,
  ];
}

function ridSlugSimple(rid: string): string {
  const parts = rid.split('.');
  return parts[parts.length - 1] ?? rid;
}

export function computeTokyoTrafficFlowParticles(
  trafficLinks: readonly RoadLinkTelemetry[],
  polylinesBySlug: Readonly<Record<string, ReadonlyArray<readonly [number, number]>>> = TOKYO_TRAFFIC_LINK_POLYLINES,
  phaseSec = 0,
): TokyoFlowDot[] {
  const dots: TokyoFlowDot[] = [];
  for (let i = 0; i < trafficLinks.length; i += 1) {
    const link = trafficLinks[i]!;
    const slug = ridSlugSimple(link.rid);
    const poly = polylinesBySlug[slug] ?? [[link.lon - 0.0009, link.lat - 0.0004], [link.lon + 0.0009, link.lat + 0.0004]];
    const dotCount = link.volumeVehPerHour >= 1600 ? 4 : link.volumeVehPerHour >= 950 ? 3 : 2;
    const speedFactor = link.laneClosureActive
      ? 0.035
      : Math.max(0.04, Math.min(0.18, link.avgSpeedKmH / 260));
    const colorKey = link.laneClosureActive || link.congestionIndex >= 0.6
      ? 'congested'
      : link.congestionIndex >= 0.45
        ? 'moderate'
        : 'calm';
    for (let j = 0; j < dotCount; j += 1) {
      const t = (j / dotCount) + phaseSec * speedFactor + i * 0.07;
      const [lon, lat] = samplePolyline(poly, t);
      dots.push({
        id: `${link.rid}-dot-${j}`,
        rid: link.rid,
        label: link.labelJa,
        kind: 'traffic',
        lon,
        lat,
        alt: 5.5,
        colorKey,
        metricLabel: `${link.volumeVehPerHour}台/h · ${link.avgSpeedKmH}km/h`,
      });
    }
  }
  return dots;
}

export function computeTokyoRidershipCorridors(
  stationRidershipFlows: readonly StationRidershipFlow[],
): TokyoRidershipCorridor[] {
  const out: TokyoRidershipCorridor[] = [];
  for (const flow of stationRidershipFlows) {
    // Fail-closed privacy guard: aggregate k >= 15 only, zero individual tracking.
    if (flow.kAnonymityMin < HUMAN_FLOW_K_ANONYMITY_MIN || flow.individualTrackingForbidden !== true) {
      continue;
    }
    const slug = ridSlugSimple(flow.rid);
    const spec = TOKYO_STATION_RIDERSHIP_CORRIDORS[slug];
    if (!spec) continue;
    const colorKey = slug.includes('shinkansen')
      ? 'shinkansen'
      : slug.includes('metro')
        ? 'metro'
        : 'rail';
    out.push({
      rid: flow.rid,
      stationNameJa: flow.stationNameJa,
      directionLabel: spec.directionLabel,
      path: spec.coords.map(([lon, lat]) => [lon, lat, colorKey === 'metro' ? 9 : 14] as const),
      dailyPassengersEstimate: flow.dailyPassengersEstimate,
      peakHourSharePct: flow.peakHourSharePct,
      kAnonymityMin: flow.kAnonymityMin,
      colorKey,
    });
  }
  return out;
}

export function computeTokyoRidershipFlowParticles(
  stationRidershipFlows: readonly StationRidershipFlow[],
  phaseSec = 0,
): TokyoFlowDot[] {
  const corridors = computeTokyoRidershipCorridors(stationRidershipFlows);
  const dots: TokyoFlowDot[] = [];
  for (let i = 0; i < corridors.length; i += 1) {
    const c = corridors[i]!;
    const coords2d = c.path.map(([lon, lat]) => [lon, lat] as const);
    const dotCount = c.dailyPassengersEstimate >= 300_000 ? 6 : c.dailyPassengersEstimate >= 150_000 ? 4 : 3;
    const speed = 0.055 + Math.min(0.06, c.peakHourSharePct / 400);
    for (let j = 0; j < dotCount; j += 1) {
      const dir = j % 2 === 0 ? 1 : -1;
      const t = (j / dotCount) + phaseSec * speed * dir + i * 0.13;
      const [lon, lat] = samplePolyline(coords2d, t);
      dots.push({
        id: `${c.rid}-flow-${j}`,
        rid: c.rid,
        label: c.stationNameJa,
        kind: 'ridership',
        lon,
        lat,
        alt: c.colorKey === 'metro' ? 11 : 16,
        colorKey: c.colorKey,
        kAnonymityMin: c.kAnonymityMin,
        metricLabel: `${Math.round(c.dailyPassengersEstimate / 1000)}k人/日 · k≥${c.kAnonymityMin}`,
      });
    }
  }
  return dots;
}

export function computeTokyoHumanFlowBreathing(
  humanFlowMeshes: readonly HumanFlowMeshCell[],
  phaseSec = 0,
): TokyoHumanFlowBreathRing[] {
  const rings: TokyoHumanFlowBreathRing[] = [];
  for (let i = 0; i < humanFlowMeshes.length; i += 1) {
    const m = humanFlowMeshes[i]!;
    // Fail-closed privacy guard: aggregate k >= 15 only, zero individual tracking.
    if (m.kAnonymityMin < HUMAN_FLOW_K_ANONYMITY_MIN || m.individualTrackingForbidden !== true) {
      continue;
    }
    const wave = (Math.sin(phaseSec * 1.4 + i * 0.85) + 1) * 0.5;
    const baseRadiusM = 58 + Math.min(54, m.densityPerSqM * 165);
    rings.push({
      rid: m.rid,
      districtJa: m.districtJa,
      lon: m.lon,
      lat: m.lat,
      radiusM: Math.round((baseRadiusM + wave * 18) * 10) / 10,
      alpha: Math.round(48 + (1 - wave) * 62),
      kAnonymityMin: m.kAnonymityMin,
    });
  }
  return rings;
}

export function computeJmaWindDriftVectors(
  weather: JmaTokyoWeatherObservation | null | undefined,
  phaseSec = 0,
): JmaWindVectorSegment[] {
  if (!weather) return [];
  const speed = typeof weather.windSpeedMs === 'number' && Number.isFinite(weather.windSpeedMs)
    ? Math.max(0.4, Math.min(18, weather.windSpeedMs))
    : 1.2;
  // JMA 16-point compass (1=NNE..16=N); wind blows FROM dir16, so downwind drift adds 180 deg.
  const dir16 = typeof weather.windDirection16 === 'number' && weather.windDirection16 >= 1 && weather.windDirection16 <= 16
    ? weather.windDirection16
    : 10; // SW gentle default if unmeasured
  const toDeg = (dir16 * 22.5 + 180) % 360;
  const rad = (toDeg * Math.PI) / 180;
  const dxUnit = Math.sin(rad);
  const dyUnit = Math.cos(rad);
  const shaftLon = dxUnit * (0.00055 + speed * 0.00009);
  const shaftLat = dyUnit * (0.00045 + speed * 0.000075);

  const lons = [139.7602, 139.7668, 139.7734];
  const lats = [35.6758, 35.6812, 35.6866];
  const segs: JmaWindVectorSegment[] = [];

  for (let ix = 0; ix < lons.length; ix += 1) {
    for (let iy = 0; iy < lats.length; iy += 1) {
      const idx = ix * lats.length + iy;
      const sway = Math.sin(phaseSec * 1.1 + idx * 0.7) * 0.00018;
      const x0 = lons[ix]! + dxUnit * sway;
      const y0 = lats[iy]! + dyUnit * sway;
      const x1 = x0 + shaftLon;
      const y1 = y0 + shaftLat;
      segs.push({
        id: `wind-${ix}-${iy}-shaft`,
        path: [[x0, y0, 26], [x1, y1, 26]],
      });
      const headScale = 0.34;
      const leftAngle = rad + Math.PI * 0.82;
      const rightAngle = rad - Math.PI * 0.82;
      const headLen = Math.hypot(shaftLon, shaftLat) * headScale;
      segs.push({
        id: `wind-${ix}-${iy}-head`,
        path: [
          [x1 + Math.sin(leftAngle) * headLen, y1 + Math.cos(leftAngle) * headLen, 26],
          [x1, y1, 26],
          [x1 + Math.sin(rightAngle) * headLen, y1 + Math.cos(rightAngle) * headLen, 26],
        ],
      });
    }
  }
  return segs;
}

// ── 4. Point-Click → Ontology SQL Delta Cell Builder ──

export type LivingSqlProvenance = 'observed' | 'pinned-fallback' | 'hypothesis' | 'unavailable';

export interface LivingSqlDeltaCell {
  readonly targetId: string;
  readonly rid: string;
  readonly label: string;
  readonly provenance: LivingSqlProvenance;
  readonly provenanceLabel: string;
  readonly tableName: string;
  readonly sql: string;
  readonly note: string;
}

export function escapeSqlStringLiteral(raw: string): string {
  return raw.replace(/'/g, "''");
}

export type LivingSqlPointTarget =
  | {
      readonly kind: 'seismic';
      readonly id: string;
      readonly title: string;
      readonly sources: readonly RealtimeSourceStatus[];
    }
  | {
      readonly kind: 'eonet';
      readonly id: string;
      readonly title: string;
      readonly sources: readonly RealtimeSourceStatus[];
    }
  | {
      readonly kind: 'station';
      readonly id: string;
      readonly name: string;
      readonly epoch: string;
      readonly sources: readonly RealtimeSourceStatus[];
    }
  | {
      readonly kind: 'sub-earth';
      readonly rid: string;
      readonly label: string;
      readonly epistemicStatus?: 'observed' | 'hypothesis';
      readonly dynamicFreshness?: 'live-jma-edge' | 'pinned-ipfs-fallback' | null;
    };

export function buildPointClickSqlCell(target: LivingSqlPointTarget): LivingSqlDeltaCell {
  if (target.kind === 'seismic') {
    const prov = resolveFeedProvenance(target.sources, 'usgs-earthquakes');
    const safeId = escapeSqlStringLiteral(target.id);
    const isFb = prov === 'pinned-fallback';
    return {
      targetId: target.id,
      rid: `ri.ontology.yataverse.seismic.${target.id}`,
      label: target.title,
      provenance: prov,
      provenanceLabel: isFb ? 'pinned-fallback (補完)' : 'observed (live)',
      tableName: 'realtime_events',
      sql: `SELECT id, title, magnitude, depth_km, lat, lon, occurred_at, provenance\nFROM realtime_events\nWHERE id = '${safeId}';`,
      note: isFb ? 'IPFS 補完スナップショット由来' : 'USGS live feed 観測レコード',
    };
  }
  if (target.kind === 'eonet') {
    const prov = resolveFeedProvenance(target.sources, 'nasa-eonet');
    const safeId = escapeSqlStringLiteral(target.id);
    const isFb = prov === 'pinned-fallback';
    return {
      targetId: target.id,
      rid: `ri.ontology.yataverse.eonet.${target.id}`,
      label: target.title,
      provenance: prov,
      provenanceLabel: isFb ? 'pinned-fallback (補完)' : 'observed (live)',
      tableName: 'realtime_events',
      sql: `SELECT id, title, category, lat, lon, occurred_at, provenance\nFROM realtime_events\nWHERE id = '${safeId}';`,
      note: isFb ? 'IPFS 補完スナップショット由来' : 'NASA EONET live feed 観測レコード',
    };
  }
  if (target.kind === 'station') {
    const prov = resolveFeedProvenance(target.sources, 'celestrak-stations');
    const safeId = escapeSqlStringLiteral(target.id);
    const isFb = prov === 'pinned-fallback';
    return {
      targetId: target.id,
      rid: `ri.ontology.yataverse.station.${target.id}`,
      label: target.name,
      provenance: prov,
      provenanceLabel: isFb ? 'pinned-fallback (補完)' : 'observed (live)',
      tableName: 'realtime_stations',
      sql: `SELECT id, name, norad_cat_id, altitude_km, velocity_km_s, lat, lon, provenance\nFROM realtime_stations\nWHERE id = '${safeId}';`,
      note: isFb ? `補完軌道 GP epoch ${target.epoch.slice(0, 10)}` : 'CelesTrak live GP elements',
    };
  }

  const safeRid = escapeSqlStringLiteral(target.rid);
  const slug = ridSlugSimple(target.rid);
  const isDynFb = target.dynamicFreshness === 'pinned-ipfs-fallback';
  if (slug.startsWith('flow-mesh-')) {
    return {
      targetId: slug,
      rid: target.rid,
      label: target.label,
      provenance: isDynFb ? 'pinned-fallback' : 'observed',
      provenanceLabel: isDynFb ? 'pinned-fallback · k≥15' : 'observed · k≥15',
      tableName: 'pedestrian_mesh_flows',
      sql: `SELECT rid, district_ja, aggregate_count, k_anonymity_min, underground_share_pct\nFROM pedestrian_mesh_flows\nWHERE rid = '${safeRid}';`,
      note: '匿名集計メッシュ (kAnonymityMin >= 15・個人追跡なし)',
    };
  }
  if (slug.startsWith('ridership-')) {
    return {
      targetId: slug,
      rid: target.rid,
      label: target.label,
      provenance: isDynFb ? 'pinned-fallback' : 'observed',
      provenanceLabel: isDynFb ? 'pinned-fallback · k≥15' : 'observed · k≥15',
      tableName: 'station_ridership_flows',
      sql: `SELECT rid, station_name_ja, daily_passengers_estimate, peak_hour_share_pct, k_anonymity_min\nFROM station_ridership_flows\nWHERE rid = '${safeRid}';`,
      note: '駅乗降匿名フロー (kAnonymityMin >= 15)',
    };
  }
  if (slug.startsWith('traffic-')) {
    return {
      targetId: slug,
      rid: target.rid,
      label: target.label,
      provenance: isDynFb ? 'pinned-fallback' : 'observed',
      provenanceLabel: isDynFb ? 'pinned-fallback' : 'observed · live-jma-edge',
      tableName: 'road_traffic_links',
      sql: `SELECT rid, label_ja, volume_veh_per_h, avg_speed_kmh, congestion_index\nFROM road_traffic_links\nWHERE rid = '${safeRid}';`,
      note: '道路リンク統計テレメトリ',
    };
  }
  if (slug.startsWith('weather-jma-')) {
    return {
      targetId: slug,
      rid: target.rid,
      label: target.label,
      provenance: isDynFb ? 'pinned-fallback' : 'observed',
      provenanceLabel: isDynFb ? 'pinned-fallback' : 'observed · live-jma-edge',
      tableName: 'jma_weather_observations',
      sql: `SELECT rid, station_id, temp_c, wind_speed_ms, precipitation_mm_h, freshness\nFROM jma_weather_observations\nWHERE rid = '${safeRid}';`,
      note: isDynFb ? 'IPFS 気象補完スナップショット' : '気象庁 AMeDAS live-jma-edge',
    };
  }
  const isHyp = target.epistemicStatus === 'hypothesis';
  return {
    targetId: slug,
    rid: target.rid,
    label: target.label,
    provenance: isHyp ? 'hypothesis' : isDynFb ? 'pinned-fallback' : 'observed',
    provenanceLabel: isHyp ? 'hypothesis (proposalOnly)' : isDynFb ? 'pinned-fallback' : 'observed',
    tableName: 'sub_earth_objects',
    sql: `SELECT rid, domain, kotoba_type, label_ja, epistemic_status\nFROM sub_earth_objects\nWHERE rid = '${safeRid}';`,
    note: isHyp ? '仮説ノード (observedPromotionForbidden)' : '東京駅 14-band オントロジーオブジェクト',
  };
}

// ── 5. Living Map Phase 2: Bot / Collector Activity Arcs, Replay Filter & Ledger Helpers ──

export const LIVING_REPLAY_WINDOW_MS = 6 * 60 * 60 * 1000; // -6h replay window

export interface BotArcPulseDot {
  readonly id: string;
  readonly entryId: string;
  readonly actor: string;
  readonly lon: number;
  readonly lat: number;
  readonly provenance: 'observed' | 'pinned-fallback' | 'bot-commit';
}

export interface ActivityLedgerDiffResult {
  readonly initialLoad: boolean;
  readonly changed: boolean;
  readonly newEntries: readonly ActivityLedgerEntry[];
  readonly ripples: readonly LivingRippleEvent[];
}

export function formatActivityTimeHHMM(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '--:--';
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function filterActivityEntriesForReplay(
  entries: readonly ActivityLedgerEntry[],
  replayEpochMs: number,
  nowLocked: boolean,
): readonly ActivityLedgerEntry[] {
  if (nowLocked || !Number.isFinite(replayEpochMs)) return entries;
  return entries.filter((e) => {
    const ms = Date.parse(e.observedAt);
    if (!Number.isFinite(ms)) return true;
    // Always keep pinned-fallback baseline visible; observed/commit entries appear up to replayEpochMs.
    return e.provenance === 'pinned-fallback' || ms <= replayEpochMs;
  });
}

export function findNearestReplayCheckpoint(
  checkpoints: readonly ActivityReplayCheckpoint[],
  epochMs: number,
): ActivityReplayCheckpoint | null {
  if (checkpoints.length === 0 || !Number.isFinite(epochMs)) return null;
  let best = checkpoints[0]!;
  let bestDist = Math.abs(Date.parse(best.observedAt) - epochMs);
  for (let i = 1; i < checkpoints.length; i += 1) {
    const c = checkpoints[i]!;
    const ms = Date.parse(c.observedAt);
    if (!Number.isFinite(ms)) continue;
    const dist = Math.abs(ms - epochMs);
    if (dist < bestDist) {
      best = c;
      bestDist = dist;
    }
  }
  return best;
}

export function buildBotArcsFromLedgerEntries(
  entries: readonly ActivityLedgerEntry[],
  options?: { readonly maxArcs?: number; readonly scaleFilter?: 'globe' | 'sub-earth' },
): LivingBotIngestArc[] {
  const maxArcs = Math.max(1, Math.min(24, options?.maxArcs ?? 12));
  const out: LivingBotIngestArc[] = [];
  for (const e of entries) {
    if (out.length >= maxArcs) break;
    if (options?.scaleFilter === 'sub-earth' && e.scale !== 'sub-earth' && e.actor !== 'yataverse-commit-dag') {
      continue;
    }
    // Avoid degenerate zero-length arcs on Sub-Earth by anchoring Tokyo edge hub slightly south-west of Tokyo Station.
    const samePoint = Math.abs(e.hubCoord.lon - e.targetCoord.lon) < 0.002 && Math.abs(e.hubCoord.lat - e.targetCoord.lat) < 0.002;
    const fromLon = samePoint ? 139.7575 : e.hubCoord.lon;
    const fromLat = samePoint ? 35.6752 : e.hubCoord.lat;
    out.push({
      id: e.entryId,
      botId: e.actor,
      role: e.role,
      fromLon,
      fromLat,
      toLon: e.targetCoord.lon,
      toLat: e.targetCoord.lat,
      targetRid: e.rid,
      commitCid: e.commitHead,
      commitSeq: e.commitSeq,
      emittedAt: e.observedAt,
      durationMs: 3200,
      provenance: e.provenance === 'bot-commit' ? 'bot-commit' : 'observed',
    });
  }
  return out;
}

export function buildBotStreamHookFromLedger(
  ledger: ActivityLedgerResponse | null,
  options?: { readonly enabled?: boolean; readonly replayEpochMs?: number; readonly maxConcurrentArcs?: number },
): LivingBotStreamHook {
  const enabled = Boolean(options?.enabled && ledger);
  const maxConcurrentArcs = options?.maxConcurrentArcs ?? 12;
  return {
    phase: 'phase-2-bot-dag-stream',
    enabled,
    maxConcurrentArcs,
    getArcs: (ctx) => {
      if (!enabled || !ledger) return [];
      const scaleFilter = ctx.activeScaleBand.startsWith('L-') ? 'sub-earth' : 'globe';
      const activeEntries = filterActivityEntriesForReplay(
        ledger.entries,
        options?.replayEpochMs ?? ctx.epochMs,
        ctx.nowLocked,
      );
      return buildBotArcsFromLedgerEntries(activeEntries, { maxArcs: maxConcurrentArcs, scaleFilter });
    },
    getRecentCommits: (): readonly LivingCommitLedgerEntry[] => {
      if (!ledger) return [];
      return ledger.entries.map((e) => ({
        seq: e.commitSeq,
        cid: e.commitHead,
        parentCid: e.parentCommitHead,
        actorBotId: e.actor,
        summary: e.summary,
        domainId: e.shardId,
        addedCount: e.delta.added,
        updatedCount: e.delta.updated,
        observedAt: e.observedAt,
        epistemicStatus: e.epistemicStatus,
      }));
    },
  };
}

/**
 * Compute gentle traveling pulse positions along active bot arcs (calm, non-strobe).
 */
export function computeBotArcPulseDots(
  arcs: readonly LivingBotIngestArc[],
  entriesById: ReadonlyMap<string, ActivityLedgerEntry>,
  phaseSec: number,
): BotArcPulseDot[] {
  const out: BotArcPulseDot[] = [];
  for (let i = 0; i < arcs.length; i += 1) {
    const a = arcs[i]!;
    const speed = 0.22 + (i % 3) * 0.04;
    const t = ((phaseSec * speed + i * 0.27) % 1 + 1) % 1;
    const lon = a.fromLon + (a.toLon - a.fromLon) * t;
    const lat = a.fromLat + (a.toLat - a.fromLat) * t;
    const entry = entriesById.get(a.id);
    out.push({
      id: `bot-pulse-${a.id}`,
      entryId: a.id,
      actor: a.botId,
      lon,
      lat,
      provenance: entry?.provenance ?? (a.provenance === 'bot-commit' ? 'bot-commit' : 'observed'),
    });
  }
  return out;
}

export function diffActivityLedgerEntries(
  prev: ActivityLedgerResponse | null,
  next: ActivityLedgerResponse,
  nowMs: number,
): ActivityLedgerDiffResult {
  if (!prev) {
    return { initialLoad: true, changed: false, newEntries: [], ripples: [] };
  }
  if (prev.head.etag === next.head.etag) {
    return { initialLoad: false, changed: false, newEntries: [], ripples: [] };
  }
  const prevHeads = new Set(prev.entries.map((e) => `${e.actor}:${e.commitHead}`));
  const newEntries = next.entries.filter((e) => !prevHeads.has(`${e.actor}:${e.commitHead}`));
  const ripples: LivingRippleEvent[] = [];
  for (const e of newEntries) {
    if (ripples.length >= 12) break;
    const sourceFeed: RealtimeFeedId =
      e.feedId === 'usgs-earthquakes'
      || e.feedId === 'nasa-eonet'
      || e.feedId === 'noaa-swpc'
      || e.feedId === 'celestrak-stations'
        ? e.feedId
        : 'usgs-earthquakes';
    ripples.push({
      id: `rp-bot-${nowMs}-${e.entryId}`,
      rid: e.rid,
      lon: e.targetCoord.lon,
      lat: e.targetCoord.lat,
      kind: e.delta.added > 0 ? 'added' : 'updated',
      sourceFeed,
      provenance: e.provenance === 'pinned-fallback' ? 'pinned-fallback' : 'observed',
      maxRadiusPx: 30,
      bornAtMs: nowMs,
    });
  }
  return {
    initialLoad: false,
    changed: newEntries.length > 0,
    newEntries,
    ripples,
  };
}

export function buildActivityEntrySqlCell(entry: ActivityLedgerEntry): LivingSqlDeltaCell {
  const shortHead = formatShortHeadChip(entry.commitHead);
  const prov: LivingSqlProvenance =
    entry.provenance === 'pinned-fallback'
      ? 'pinned-fallback'
      : 'observed';
  const provLabel =
    entry.provenance === 'pinned-fallback'
      ? `pinned-fallback · ${shortHead}`
      : entry.provenance === 'bot-commit'
        ? `bot-commit · ${shortHead}`
        : `observed · ${shortHead}`;
  return {
    targetId: entry.entryId,
    rid: entry.rid,
    label: `${entry.actor} · ${entry.region}`,
    provenance: prov,
    provenanceLabel: provLabel,
    tableName: entry.tableName,
    sql: entry.sqlPreview,
    note: `commit ${shortHead} · +${entry.delta.added} / ~${entry.delta.updated} · ${entry.shardId}`,
  };
}
