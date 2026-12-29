// AWAI-4755: Deterministic Cosmic & Realtime Vertex What-if evaluator (proposalOnly: true).
// Pure module: zero node:* imports, zero DOM globals, zero external hosts.
// Data != Authority: never presents simulations as live emergency alerts.
import {
  REALTIME_GLOBAL_HUBS,
  haversineKm,
  kpToNoaaGScale,
  type OrbitalStationObject,
  type SeismicEventObject,
  type SpaceWeatherObservationObject,
} from '../../../ontology/realtime/realtime-telemetry-ontology.mts';
import type { L0DomainShardEntity, L0DomainShardLink } from './l0-domain-shards-loader.mts';

export type CosmicVertexScenarioId =
  | 'seismic-hub-stress'
  | 'geomagnetic-storm-g4'
  | 'corridor-reroute';

export interface CosmicVertexStressedNode {
  readonly id: string;
  readonly label: string;
  readonly kind: 'epicenter' | 'hub' | 'station' | 'chokepoint' | 'domain-entity';
  readonly lat: number;
  readonly lon: number;
  readonly stressScore: number;
  readonly distanceKm: number;
  readonly hop: 0 | 1;
  readonly attenuation: 'direct' | 'regional-cascade' | 'orbital-exposure' | 'corridor-reroute';
}

export interface CosmicVertexCascadeArc {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly fromLat: number;
  readonly fromLon: number;
  readonly toLat: number;
  readonly toLon: number;
  readonly label: string;
  readonly stressScore: number;
  readonly distanceKm: number;
}

export interface CosmicVertexWhatIfResult {
  readonly scenarioId: CosmicVertexScenarioId;
  readonly title: string;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly deterministic: true;
  readonly radiusKm: number | null;
  readonly epicenter: {
    readonly id: string;
    readonly label: string;
    readonly lat: number;
    readonly lon: number;
    readonly magnitudeLabel: string;
  };
  readonly baselineSummary: string;
  readonly metrics: {
    readonly primaryCount: number;
    readonly primaryLabel: string;
    readonly cascadeCount: number;
    readonly cascadeLabel: string;
    readonly maxStressScore: number;
    readonly deltaSummary: string;
  };
  readonly stressedNodes: readonly CosmicVertexStressedNode[];
  readonly cascadeArcs: readonly CosmicVertexCascadeArc[];
  readonly explanationRules: readonly string[];
}

export interface EvaluateCosmicVertexInput {
  readonly scenarioId: CosmicVertexScenarioId;
  readonly seismicEvents?: readonly SeismicEventObject[];
  readonly orbitalStations?: readonly OrbitalStationObject[];
  readonly spaceWeather?: SpaceWeatherObservationObject | null;
  readonly domainEntities?: readonly L0DomainShardEntity[];
  readonly domainLinks?: readonly L0DomainShardLink[];
  readonly epicenterOverride?: { readonly lat: number; readonly lon: number; readonly label: string; readonly magnitude?: number } | null;
  readonly radiusKm?: number;
  readonly selectedEntityId?: string | null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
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

function normalizeVertexToken(raw: string | null | undefined): CosmicVertexScenarioId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'seismic' || tok === 'seismic-hub-stress' || tok === 'quake') return 'seismic-hub-stress';
  if (tok === 'geomagnetic' || tok === 'g4' || tok === 'geomagnetic-storm-g4' || tok === 'solar') return 'geomagnetic-storm-g4';
  if (tok === 'corridor' || tok === 'reroute' || tok === 'corridor-reroute' || tok === 'chokepoint') return 'corridor-reroute';
  return null;
}

export function parseVertexScenarioParam(searchOrUrl = '', hash = ''): CosmicVertexScenarioId | null {
  const fromSearch = normalizeVertexToken(new URLSearchParams(extractQueryString(searchOrUrl)).get('vertex'));
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeVertexToken(new URLSearchParams(hash.slice(qIdx + 1)).get('vertex'));
      if (fromHash) return fromHash;
    }
  }
  return null;
}

const DEFAULT_FALLBACK_BACKBONE: readonly {
  readonly id: string;
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
  readonly peers: readonly { readonly id: string; readonly label: string; readonly lat: number; readonly lon: number; readonly linkType: string }[];
}[] = [
  {
    id: 'chk-malacca',
    label: 'Strait of Malacca',
    lat: 1.43,
    lon: 102.89,
    peers: [
      { id: 'port-singapore', label: 'Port of Singapore', lat: 1.2644, lon: 103.822, linkType: 'maritime-lane' },
      { id: 'chk-hormuz', label: 'Strait of Hormuz', lat: 26.5667, lon: 56.25, linkType: 'maritime-lane' },
      { id: 'payrail:fast', label: 'FAST / PayNow (SGD)', lat: 1.28, lon: 103.85, linkType: 'settlement-corridor' },
      { id: 'payrail:bojnet', label: 'BOJ-NET (JPY)', lat: 35.68, lon: 139.76, linkType: 'settlement-corridor' },
    ],
  },
  {
    id: 'chk-suez',
    label: 'Suez Canal',
    lat: 30.5852,
    lon: 32.2654,
    peers: [
      { id: 'chk-babelmandeb', label: 'Bab el-Mandeb Strait', lat: 12.5833, lon: 43.3333, linkType: 'maritime-lane' },
      { id: 'port-rotterdam', label: 'Port of Rotterdam', lat: 51.9244, lon: 4.4777, linkType: 'maritime-lane' },
      { id: 'payrail:chaps', label: 'CHAPS (GBP)', lat: 51.51, lon: -0.09, linkType: 'settlement-corridor' },
    ],
  },
];

export function evaluateCosmicVertexWhatIf(input: EvaluateCosmicVertexInput): CosmicVertexWhatIfResult {
  const { scenarioId } = input;

  if (scenarioId === 'seismic-hub-stress') {
    const radiusKm = typeof input.radiusKm === 'number' && Number.isFinite(input.radiusKm) && input.radiusKm > 0
      ? Math.round(input.radiusKm)
      : 1500;
    const sortedQuakes = [...(input.seismicEvents ?? [])].sort(
      (a, b) => (b.magnitude - a.magnitude) || b.occurredAt.localeCompare(a.occurredAt),
    );
    const topQuake = sortedQuakes[0] ?? null;
    const epi = input.epicenterOverride
      ? {
          id: 'override-epicenter',
          label: input.epicenterOverride.label,
          lat: input.epicenterOverride.lat,
          lon: input.epicenterOverride.lon,
          magnitude: input.epicenterOverride.magnitude ?? 6.8,
          sourceNote: 'configured Pacific Rim reference epicenter',
        }
      : topQuake
        ? {
            id: topQuake.id,
            label: topQuake.title,
            lat: topQuake.lat,
            lon: topQuake.lon,
            magnitude: topQuake.magnitude,
            sourceNote: 'strongest live USGS :realtime/SeismicEvent',
          }
        : {
            id: 'pacific-rim-ref',
            label: 'M 6.8 · Pacific Rim Reference (Off Sendai)',
            lat: 38.1,
            lon: 142.8,
            magnitude: 6.8,
            sourceNote: 'deterministic reference epicenter (no live seismic row loaded)',
          };

    const magFactor = clamp01((epi.magnitude - 2.0) / 6.0);
    const candidateNodes: Array<{
      id: string;
      label: string;
      kind: 'hub' | 'domain-entity';
      lat: number;
      lon: number;
      distanceKm: number;
    }> = [];

    for (const hub of REALTIME_GLOBAL_HUBS) {
      candidateNodes.push({
        id: hub.id,
        label: hub.label,
        kind: 'hub',
        lat: hub.lat,
        lon: hub.lon,
        distanceKm: haversineKm(epi.lat, epi.lon, hub.lat, hub.lon),
      });
    }
    for (const ent of input.domainEntities ?? []) {
      candidateNodes.push({
        id: ent.id,
        label: ent.name,
        kind: 'domain-entity',
        lat: ent.lat,
        lon: ent.lon,
        distanceKm: haversineKm(epi.lat, epi.lon, ent.lat, ent.lon),
      });
    }
    candidateNodes.sort((a, b) => (a.distanceKm - b.distanceKm) || a.id.localeCompare(b.id));

    const directHits = candidateNodes.filter((c) => c.distanceKm <= radiusKm);
    const cascadePool = directHits.length > 0 ? directHits.slice(0, 8) : candidateNodes.slice(0, 4);
    const isOceanicFallback = directHits.length === 0;

    const stressedNodes: CosmicVertexStressedNode[] = [
      {
        id: epi.id,
        label: epi.label,
        kind: 'epicenter',
        lat: epi.lat,
        lon: epi.lon,
        stressScore: round1(100 * clamp01(0.4 + 0.6 * magFactor)),
        distanceKm: 0,
        hop: 0,
        attenuation: 'direct',
      },
    ];
    const cascadeArcs: CosmicVertexCascadeArc[] = [];

    for (const target of cascadePool) {
      const decay = isOceanicFallback
        ? Math.exp(-target.distanceKm / Math.max(radiusKm * 2.5, 4500))
        : Math.max(0.15, 1 - target.distanceKm / (radiusKm * 1.15));
      const stressScore = round1(Math.max(12, Math.min(99, 100 * (0.35 + 0.65 * magFactor) * decay)));
      stressedNodes.push({
        id: target.id,
        label: target.label,
        kind: target.kind,
        lat: target.lat,
        lon: target.lon,
        stressScore,
        distanceKm: target.distanceKm,
        hop: 1,
        attenuation: isOceanicFallback ? 'regional-cascade' : 'direct',
      });
      cascadeArcs.push({
        id: 'arc:' + epi.id + '->' + target.id,
        fromId: epi.id,
        toId: target.id,
        fromLat: epi.lat,
        fromLon: epi.lon,
        toLat: target.lat,
        toLon: target.lon,
        label: target.label + ' (' + Math.round(target.distanceKm) + ' km)',
        stressScore,
        distanceKm: target.distanceKm,
      });
    }

    const maxStress = stressedNodes.reduce((acc, n) => Math.max(acc, n.stressScore), 0);
    return {
      scenarioId,
      title: 'Seismic Hub Stress (1-Hop Cascade)',
      proposalOnly: true,
      grantsAuthority: false,
      deterministic: true,
      radiusKm,
      epicenter: {
        id: epi.id,
        label: epi.label,
        lat: epi.lat,
        lon: epi.lon,
        magnitudeLabel: 'M ' + epi.magnitude.toFixed(1),
      },
      baselineSummary: 'Source: ' + epi.sourceNote + ' · radius ' + radiusKm + ' km',
      metrics: {
        primaryCount: directHits.length,
        primaryLabel: 'Direct Hits',
        cascadeCount: cascadeArcs.length,
        cascadeLabel: '1-Hop Arcs',
        maxStressScore: maxStress,
        deltaSummary: isOceanicFallback
          ? 'Oceanic attenuation (0 hubs inside ' + radiusKm + ' km; nearest 4 hubs linked)'
          : directHits.length + ' hub(s)/node(s) inside ' + radiusKm + ' km',
      },
      stressedNodes,
      cascadeArcs,
      explanationRules: [
        'Epicenter M ' + epi.magnitude.toFixed(1) + ' (' + epi.lat.toFixed(2) + ', ' + epi.lon.toFixed(2) + ') evaluated with spherical Haversine attenuation.',
        isOceanicFallback
          ? 'Zero hubs lie strictly within ' + radiusKm + ' km; displaying deterministic 1-hop regional cascade to the 4 nearest global hubs.'
          : 'Direct radius hits (' + directHits.length + ') mapped with 1-hop inverse-distance stress weighting.',
        'proposalOnly · deterministic simulation (Data != Authority; not an emergency alert).',
      ],
    };
  }

  if (scenarioId === 'geomagnetic-storm-g4') {
    const liveKp = input.spaceWeather?.kpIndex ?? null;
    const liveG = input.spaceWeather?.gScale ?? kpToNoaaGScale(liveKp);
    const liveWind = input.spaceWeather?.solarWindSpeedKmS ?? null;
    const simulatedKp = 8.0;
    const kpDelta = liveKp !== null ? round1(simulatedKp - liveKp) : null;

    const stations = input.orbitalStations ?? [];
    const polarHubs = REALTIME_GLOBAL_HUBS.filter((h) => Math.abs(h.lat) >= 48);

    const stressedNodes: CosmicVertexStressedNode[] = [
      {
        id: 'auroral-north-pole',
        label: 'North Magnetic Auroral Oval',
        kind: 'epicenter',
        lat: 68.0,
        lon: -15.0,
        stressScore: 92,
        distanceKm: 0,
        hop: 0,
        attenuation: 'orbital-exposure',
      },
    ];
    const cascadeArcs: CosmicVertexCascadeArc[] = [];

    for (const st of stations.slice(0, 4)) {
      const latExposure = clamp01(Math.abs(st.lat) / 55);
      const stressScore = round1(58 + 34 * latExposure);
      stressedNodes.push({
        id: st.id,
        label: st.name + ' (' + Math.round(st.altitudeKm) + ' km)',
        kind: 'station',
        lat: st.lat,
        lon: st.lon,
        stressScore,
        distanceKm: Math.round(st.altitudeKm),
        hop: 1,
        attenuation: 'orbital-exposure',
      });
      cascadeArcs.push({
        id: 'g4:' + st.id,
        fromId: 'auroral-north-pole',
        toId: st.id,
        fromLat: 68.0,
        fromLon: -15.0,
        toLat: st.lat,
        toLon: st.lon,
        label: st.name + ' drag / VHF risk',
        stressScore,
        distanceKm: haversineKm(68.0, -15.0, st.lat, st.lon),
      });
    }

    for (const hub of polarHubs) {
      const stressScore = round1(45 + 42 * clamp01((Math.abs(hub.lat) - 45) / 25));
      stressedNodes.push({
        id: hub.id,
        label: hub.label,
        kind: 'hub',
        lat: hub.lat,
        lon: hub.lon,
        stressScore,
        distanceKm: haversineKm(68.0, -15.0, hub.lat, hub.lon),
        hop: 1,
        attenuation: 'regional-cascade',
      });
      cascadeArcs.push({
        id: 'g4-hub:' + hub.id,
        fromId: 'auroral-north-pole',
        toId: hub.id,
        fromLat: 68.0,
        fromLon: -15.0,
        toLat: hub.lat,
        toLon: hub.lon,
        label: hub.icao + ' polar HF/GNSS caution',
        stressScore,
        distanceKm: haversineKm(68.0, -15.0, hub.lat, hub.lon),
      });
    }

    return {
      scenarioId,
      title: 'G4 Geomagnetic Storm (Kp 8 Coupling)',
      proposalOnly: true,
      grantsAuthority: false,
      deterministic: true,
      radiusKm: 2800,
      epicenter: {
        id: 'auroral-north-pole',
        label: 'North Auroral Oval (L0/L1/L2 Coupling)',
        lat: 68.0,
        lon: -15.0,
        magnitudeLabel: 'G4 · Kp 8.0',
      },
      baselineSummary:
        'Live NOAA SWPC baseline: '
        + (liveKp !== null ? 'Kp ' + liveKp.toFixed(2) + ' (' + liveG + ')' : 'Kp unmeasured')
        + (liveWind !== null ? ' · Wind ' + Math.round(liveWind) + ' km/s' : ''),
      metrics: {
        primaryCount: stations.length,
        primaryLabel: 'Exposed Stations',
        cascadeCount: polarHubs.length,
        cascadeLabel: 'Polar Hubs',
        maxStressScore: 92,
        deltaSummary: kpDelta !== null ? 'ΔKp +' + kpDelta.toFixed(1) + ' above live baseline' : 'Simulated Kp 8.0 (G4)',
      },
      stressedNodes,
      cascadeArcs,
      explanationRules: [
        'Combines live NOAA SWPC planetary Kp baseline (' + (liveKp !== null ? liveKp.toFixed(2) : 'unmeasured') + ') with simulated G4 storm (Kp 8.0).',
        'Flags ' + stations.length + ' orbital station(s) for LEO atmospheric drag/radio scintillation and ' + polarHubs.length + ' high-latitude aviation hub(s) (>=48 deg).',
        'Solar-terrestrial coupling spans L0 Earth, L1 Earth-Moon, and L2 Solar System.',
        'proposalOnly · deterministic simulation (Data != Authority).',
      ],
    };
  }

  // corridor-reroute
  const entities = input.domainEntities ?? [];
  const links = input.domainLinks ?? [];
  const selectedEnt = input.selectedEntityId
    ? entities.find((e) => e.id === input.selectedEntityId)
    : undefined;
  const chokepoint = selectedEnt
    ?? entities.find((e) => e.id === 'chk-malacca')
    ?? entities.find((e) => e.entityType === 'chokepoint')
    ?? entities.find((e) => e.id === 'payrail:fast')
    ?? null;

  const stressedNodes: CosmicVertexStressedNode[] = [];
  const cascadeArcs: CosmicVertexCascadeArc[] = [];
  let totalDetourKm = 0;
  let epicenterLabel = '';
  let epicenterId = '';
  let epiLat = 0;
  let epiLon = 0;

  if (chokepoint) {
    epicenterId = chokepoint.id;
    epicenterLabel = chokepoint.name;
    epiLat = chokepoint.lat;
    epiLon = chokepoint.lon;
    stressedNodes.push({
      id: chokepoint.id,
      label: chokepoint.name,
      kind: 'chokepoint',
      lat: chokepoint.lat,
      lon: chokepoint.lon,
      stressScore: 95,
      distanceKm: 0,
      hop: 0,
      attenuation: 'corridor-reroute',
    });

    const incident = links.filter((l) => l.fromId === chokepoint.id || l.toId === chokepoint.id);
    const chosenLinks = incident.length > 0 ? incident.slice(0, 8) : links.slice(0, 6);
    for (const lnk of chosenLinks) {
      const isFrom = lnk.fromId === chokepoint.id;
      const targetId = isFrom ? lnk.toId : lnk.fromId;
      const targetLabel = isFrom ? lnk.toLabel : lnk.fromLabel;
      const targetLat = isFrom ? lnk.toLat : lnk.fromLat;
      const targetLon = isFrom ? lnk.toLon : lnk.fromLon;
      const dist = lnk.distanceKm ?? haversineKm(epiLat, epiLon, targetLat, targetLon);
      const detour = round1(dist * 0.22);
      totalDetourKm += detour;
      const stressScore = round1(Math.max(38, Math.min(92, 86 - dist / 450)));
      stressedNodes.push({
        id: targetId,
        label: targetLabel,
        kind: 'domain-entity',
        lat: targetLat,
        lon: targetLon,
        stressScore,
        distanceKm: dist,
        hop: 1,
        attenuation: 'corridor-reroute',
      });
      cascadeArcs.push({
        id: 'reroute:' + lnk.id,
        fromId: epicenterId,
        toId: targetId,
        fromLat: epiLat,
        fromLon: epiLon,
        toLat: targetLat,
        toLon: targetLon,
        label: targetLabel + ' (+' + Math.round(detour) + ' km)',
        stressScore,
        distanceKm: dist,
      });
    }
  } else {
    const fb = DEFAULT_FALLBACK_BACKBONE[0]!;
    epicenterId = fb.id;
    epicenterLabel = fb.label;
    epiLat = fb.lat;
    epiLon = fb.lon;
    stressedNodes.push({
      id: fb.id,
      label: fb.label,
      kind: 'chokepoint',
      lat: fb.lat,
      lon: fb.lon,
      stressScore: 94,
      distanceKm: 0,
      hop: 0,
      attenuation: 'corridor-reroute',
    });
    for (const peer of fb.peers) {
      const dist = haversineKm(fb.lat, fb.lon, peer.lat, peer.lon);
      const detour = round1(dist * 0.22);
      totalDetourKm += detour;
      const stressScore = round1(Math.max(40, Math.min(92, 86 - dist / 450)));
      stressedNodes.push({
        id: peer.id,
        label: peer.label,
        kind: 'domain-entity',
        lat: peer.lat,
        lon: peer.lon,
        stressScore,
        distanceKm: dist,
        hop: 1,
        attenuation: 'corridor-reroute',
      });
      cascadeArcs.push({
        id: 'reroute-fb:' + peer.id,
        fromId: fb.id,
        toId: peer.id,
        fromLat: fb.lat,
        fromLon: fb.lon,
        toLat: peer.lat,
        toLon: peer.lon,
        label: peer.label + ' (+' + Math.round(detour) + ' km)',
        stressScore,
        distanceKm: dist,
      });
    }
  }

  return {
    scenarioId,
    title: 'Corridor Reroute Stress',
    proposalOnly: true,
    grantsAuthority: false,
    deterministic: true,
    radiusKm: 1800,
    epicenter: {
      id: epicenterId,
      label: epicenterLabel,
      lat: epiLat,
      lon: epiLon,
      magnitudeLabel: 'Reroute +22%',
    },
    baselineSummary: chokepoint
      ? 'Anchored on verified L0 shard entity ' + epicenterLabel + ' (' + links.length + ' shard links)'
      : 'Reference maritime/settlement backbone (Strait of Malacca)',
    metrics: {
      primaryCount: 1,
      primaryLabel: 'Disrupted Hub',
      cascadeCount: cascadeArcs.length,
      cascadeLabel: 'Rerouted Links',
      maxStressScore: stressedNodes[0]?.stressScore ?? 94,
      deltaSummary: '+' + Math.round(totalDetourKm).toLocaleString('en-US') + ' km est. detour',
    },
    stressedNodes,
    cascadeArcs,
    explanationRules: [
      'Disrupting ' + epicenterLabel + ' propagates 1-hop reroute stress across ' + cascadeArcs.length + ' linked chikyu-kukan / kinyu-kessai corridor(s).',
      'Estimated spherical detour overhead: +' + Math.round(totalDetourKm).toLocaleString('en-US') + ' km (+22% rule-of-thumb great-circle reroute).',
      'proposalOnly · deterministic simulation (Data != Authority).',
    ],
  };
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function slerpLonLat(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
  t: number,
): [number, number] {
  const aLat = lat1 * DEG_TO_RAD;
  const aLon = lon1 * DEG_TO_RAD;
  const bLat = lat2 * DEG_TO_RAD;
  const bLon = lon2 * DEG_TO_RAD;
  const ax = Math.cos(aLat) * Math.cos(aLon);
  const ay = Math.cos(aLat) * Math.sin(aLon);
  const az = Math.sin(aLat);
  const bx = Math.cos(bLat) * Math.cos(bLon);
  const by = Math.cos(bLat) * Math.sin(bLon);
  const bz = Math.sin(bLat);
  const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz));
  const omega = Math.acos(dot);
  let x: number;
  let y: number;
  let z: number;
  if (omega < 1e-6) {
    x = ax + (bx - ax) * t;
    y = ay + (by - ay) * t;
    z = az + (bz - az) * t;
  } else {
    const sinO = Math.sin(omega);
    const s1 = Math.sin((1 - t) * omega) / sinO;
    const s2 = Math.sin(t * omega) / sinO;
    x = ax * s1 + bx * s2;
    y = ay * s1 + by * s2;
    z = az * s1 + bz * s2;
  }
  return [
    Math.atan2(y, x) * RAD_TO_DEG,
    Math.atan2(z, Math.hypot(x, y)) * RAD_TO_DEG,
  ];
}

export function buildDashedGreatCircleSegments(
  fromLon: number,
  fromLat: number,
  toLon: number,
  toLat: number,
  elevateMeters = 140_000,
): Array<Array<[number, number, number]>> {
  const totalSteps = 20;
  const segments: Array<Array<[number, number, number]>> = [];
  for (let i = 0; i < totalSteps; i += 2) {
    const t0 = i / totalSteps;
    const t1 = Math.min(1, (i + 1) / totalSteps);
    const [lon0, lat0] = slerpLonLat(fromLon, fromLat, toLon, toLat, t0);
    const [lon1, lat1] = slerpLonLat(fromLon, fromLat, toLon, toLat, t1);
    if (Math.abs(lon1 - lon0) > 180) continue;
    const alt0 = Math.sin(Math.PI * t0) * elevateMeters;
    const alt1 = Math.sin(Math.PI * t1) * elevateMeters;
    segments.push([
      [lon0, lat0, alt0],
      [lon1, lat1, alt1],
    ]);
  }
  return segments;
}
