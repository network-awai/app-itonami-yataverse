// AWAI-5045: Pure Client Web Worker SQL tables for Phase 5B dynamic urban & mobility
// ontology (9 relational tables populated strictly from the already-fetched same-origin
// /ontology/v1/sub-earth/dynamic-snapshot payload; ZERO server SQL calls).
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
import type {
  DynamicMobilityGraphNode,
  DynamicUrbanSnapshotPayload,
} from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import type { DynamicSnapshotApiResponse } from '../earth-map/dynamic-mobility-loader.mts';

export const DYNAMIC_MOBILITY_SQL_TABLES = Object.freeze([
  'jma_weather_observations',
  'urban_events',
  'pedestrian_mesh_flows',
  'road_traffic_links',
  'underground_passages',
  'mobility_vehicles',
  'vehicle_models',
  'vehicle_recalls',
  'mobility_links',
] as const);

export type DynamicMobilitySqlTableName = (typeof DYNAMIC_MOBILITY_SQL_TABLES)[number];

export type DynamicMobilitySnapshotLike =
  | DynamicUrbanSnapshotPayload
  | DynamicSnapshotApiResponse;

export interface DynamicMobilitySqlInput {
  readonly dynamicSnapshot?: DynamicMobilitySnapshotLike | null;
}

export interface DynamicMobilitySqlRows {
  readonly jma_weather_observations: Array<Record<string, unknown>>;
  readonly urban_events: Array<Record<string, unknown>>;
  readonly pedestrian_mesh_flows: Array<Record<string, unknown>>;
  readonly road_traffic_links: Array<Record<string, unknown>>;
  readonly underground_passages: Array<Record<string, unknown>>;
  readonly mobility_vehicles: Array<Record<string, unknown>>;
  readonly vehicle_models: Array<Record<string, unknown>>;
  readonly vehicle_recalls: Array<Record<string, unknown>>;
  readonly mobility_links: Array<Record<string, unknown>>;
}

export interface DynamicMobilitySqlPreset {
  readonly id: string;
  readonly label: string;
  readonly sql: string;
}

export const DYNAMIC_MOBILITY_SQL_PRESETS: readonly DynamicMobilitySqlPreset[] = Object.freeze([
  Object.freeze({
    id: 'mobility-7hop-vehicle-statute',
    label: '7-Hop 車両→車種・リコール→UNSPSC→OEM→法令',
    sql: 'SELECT v.rid AS vehicle_rid, v.label_ja AS vehicle_label, v.epistemic_status, v.pii_plate_redacted, m.model_code, m.gvw_tons, r.recall_ref, r.part_unspsc_code, r.oem_label_ja, r.oem_corporate_number, m.statute_law_ids FROM mobility_vehicles v JOIN vehicle_models m ON v.model_rid = m.rid LEFT JOIN vehicle_recalls r ON r.model_rid = m.rid ORDER BY v.epistemic_status ASC, v.rid ASC',
  }),
  Object.freeze({
    id: 'mobility-rain-underground-traffic',
    label: '豪雨・地下街人流シフト (k≥15) & 道路混雑',
    sql: 'SELECT u.label_ja AS passage_ja, f.district_ja, f.aggregate_count, f.k_anonymity_min, f.underground_share_pct, t.label_ja AS road_link_ja, t.avg_speed_kmh, t.congestion_index FROM underground_passages u JOIN pedestrian_mesh_flows f ON u.primary_mesh_rid = f.rid LEFT JOIN road_traffic_links t ON u.nearby_traffic_rid = t.rid WHERE f.k_anonymity_min >= 15 ORDER BY f.underground_share_pct DESC, t.congestion_index DESC',
  }),
]);

function nearbyTrafficRidForPassage(passageRid: string): string | null {
  if (passageRid.endsWith('ug-yaechika')) return 'ri.ontology.yataverse.sub-earth.traffic-sotobori-nb';
  if (passageRid.endsWith('ug-marunouchi-central')) return 'ri.ontology.yataverse.sub-earth.traffic-gyoko';
  if (passageRid.endsWith('ug-gyoko-gallery')) return 'ri.ontology.yataverse.sub-earth.traffic-gyoko';
  if (passageRid.endsWith('ug-otemachi-connector')) return 'ri.ontology.yataverse.sub-earth.traffic-eitai';
  if (passageRid.endsWith('ug-gransta-tokyo')) return 'ri.ontology.yataverse.sub-earth.traffic-sotobori-sb';
  return 'ri.ontology.yataverse.sub-earth.traffic-sotobori-nb';
}

export function materializeDynamicMobilitySqlTables(
  input: DynamicMobilitySqlInput = {},
): DynamicMobilitySqlRows {
  const snap = input.dynamicSnapshot;
  if (!snap || typeof snap !== 'object') {
    return {
      jma_weather_observations: [],
      urban_events: [],
      pedestrian_mesh_flows: [],
      road_traffic_links: [],
      underground_passages: [],
      mobility_vehicles: [],
      vehicle_models: [],
      vehicle_recalls: [],
      mobility_links: [],
    };
  }

  const corpByRid = new Map<string, DynamicMobilityGraphNode>();
  for (const c of snap.corporates ?? []) corpByRid.set(c.rid, c);

  const statuteByRid = new Map<string, DynamicMobilityGraphNode>();
  for (const s of snap.statutes ?? []) statuteByRid.set(s.rid, s);

  const partByRid = new Map<string, { unspscCode: string; labelJa: string }>();
  for (const p of snap.parts ?? []) {
    partByRid.set(p.rid, { unspscCode: p.unspscCode, labelJa: p.labelJa });
  }

  const freshness = 'freshness' in snap ? snap.freshness : 'pinned-ipfs-fallback';
  const w = snap.weather;
  const jma_weather_observations: Array<Record<string, unknown>> = w
    ? [{
        rid: w.rid,
        station_id: w.stationId,
        station_name_ja: w.stationNameJa,
        observed_at: w.observedAt,
        temp_c: w.tempC,
        humidity_pct: w.humidityPct,
        pressure_hpa: w.pressureHpa,
        precipitation_mm_h: w.precipitationMmH,
        wind_speed_ms: w.windSpeedMs,
        gust_ms: w.gustMs,
        weather_text: w.weatherText,
        warning_level: w.warningLevel,
        rain_shift_recommended: w.rainShiftToUndergroundRecommended,
        freshness,
        epistemic_status: w.epistemicStatus,
      }]
    : [];

  const urban_events: Array<Record<string, unknown>> = (snap.events ?? []).map((ev) => ({
    rid: ev.rid,
    kotoba_type: ev.kotobaType,
    label_ja: ev.labelJa,
    venue_ja: ev.venueJa,
    lat: ev.lat,
    lon: ev.lon,
    schedule_rule: ev.scheduleRule,
    expected_attendance: ev.expectedAttendance,
    valid_from: ev.validFrom,
    valid_to: ev.validTo,
    epistemic_status: ev.epistemicStatus,
  }));

  const pedestrian_mesh_flows: Array<Record<string, unknown>> = (snap.humanFlowMeshes ?? []).map((m) => ({
    rid: m.rid,
    district_ja: m.districtJa,
    district_en: m.districtEn,
    ward: m.ward,
    mesh_size_m: m.meshSizeMeters,
    lat: m.lat,
    lon: m.lon,
    aggregate_count: m.aggregateCount,
    density_per_sqm: m.densityPerSqM,
    k_anonymity_min: m.kAnonymityMin,
    individual_tracking_forbidden: m.individualTrackingForbidden,
    underground_share_pct: m.undergroundSharePct,
    epistemic_status: m.epistemicStatus,
  }));

  const road_traffic_links: Array<Record<string, unknown>> = (snap.trafficLinks ?? []).map((tl) => ({
    rid: tl.rid,
    label_ja: tl.labelJa,
    road_rid: tl.roadRid,
    direction: tl.direction,
    lat: tl.lat,
    lon: tl.lon,
    volume_veh_per_h: tl.volumeVehPerHour,
    avg_speed_kmh: tl.avgSpeedKmH,
    heavy_vehicle_ratio_pct: tl.heavyVehicleRatioPct,
    congestion_index: tl.congestionIndex,
    weight_limit_tons: tl.weightLimitTons,
    lane_closure_active: tl.laneClosureActive,
    epistemic_status: tl.epistemicStatus,
  }));

  const underground_passages: Array<Record<string, unknown>> = (snap.undergroundPassages ?? []).map((ug) => ({
    rid: ug.rid,
    label_ja: ug.labelJa,
    label_en: ug.labelEn,
    depth_meters: ug.depthMeters,
    connected_station_area: ug.connectedStationArea,
    weather_shelter_capable: ug.weatherShelterCapable,
    primary_mesh_rid: ug.linkedMeshRids[0] ?? null,
    nearby_traffic_rid: nearbyTrafficRidForPassage(ug.rid),
    epistemic_status: ug.epistemicStatus,
  }));

  const mobility_vehicles: Array<Record<string, unknown>> = (snap.vehicles ?? []).map((v) => ({
    rid: v.rid,
    kotoba_type: v.kotobaType,
    label_ja: v.labelJa,
    vehicle_class: v.vehicleClass,
    model_rid: v.modelRid,
    operator_rid: v.operatorRid,
    road_link_rid: v.roadLinkRid,
    lat: v.lat,
    lon: v.lon,
    speed_kmh: v.speedKmH,
    pii_plate_redacted: v.piiPlateRedacted,
    contains_private_plate_pii: v.containsPrivatePlatePii,
    epistemic_status: v.epistemicStatus,
    observed_promotion_forbidden: v.observedPromotionForbidden === true,
    prompt_sha256: v.promptSha256 ?? null,
  }));

  const vehicle_models: Array<Record<string, unknown>> = (snap.vehicleModels ?? []).map((vm) => {
    const oem = corpByRid.get(vm.oemCorporateRid);
    const unspscCodes = vm.partRids
      .map((id) => partByRid.get(id)?.unspscCode ?? '')
      .filter(Boolean)
      .join(',');
    const lawIds = vm.statuteRids
      .map((id) => statuteByRid.get(id)?.lawId ?? '')
      .filter(Boolean)
      .join(',');
    return {
      rid: vm.rid,
      label_ja: vm.labelJa,
      model_code: vm.modelCode,
      oem_corporate_rid: vm.oemCorporateRid,
      oem_label_ja: oem?.labelJa ?? null,
      oem_corporate_number: oem?.corporateNumber ?? null,
      powertrain: vm.powertrain,
      length_m: vm.lengthM,
      width_m: vm.widthM,
      height_m: vm.heightM,
      gvw_tons: vm.gvwTons,
      co2_g_per_km: vm.co2GPerKm,
      unspsc_part_codes: unspscCodes,
      statute_law_ids: lawIds,
    };
  });

  const vehicle_recalls: Array<Record<string, unknown>> = (snap.recalls ?? []).map((rc) => {
    const oem = corpByRid.get(rc.oemCorporateRid);
    const part = partByRid.get(rc.partRid);
    const st = statuteByRid.get(rc.statuteRid);
    return {
      rid: rc.rid,
      recall_ref: rc.recallRef,
      label_ja: rc.labelJa,
      model_rid: rc.modelRid,
      oem_corporate_rid: rc.oemCorporateRid,
      oem_label_ja: oem?.labelJa ?? null,
      oem_corporate_number: oem?.corporateNumber ?? null,
      part_rid: rc.partRid,
      part_unspsc_code: part?.unspscCode ?? null,
      part_label_ja: part?.labelJa ?? null,
      issued_date: rc.issuedDate,
      severity: rc.severity,
      statute_rid: rc.statuteRid,
      statute_label_ja: st?.labelJa ?? null,
      statute_law_id: st?.lawId ?? null,
    };
  });

  const mobility_links: Array<Record<string, unknown>> = (snap.links ?? []).map((e) => ({
    id: e.id,
    from_rid: e.fromRid,
    to_rid: e.toRid,
    link_type: e.linkType,
    relation_kind: e.relationKind,
    label_ja: e.labelJa,
    epistemic_status: e.epistemicStatus,
    source_ref: e.sourceRef,
  }));

  return {
    jma_weather_observations,
    urban_events,
    pedestrian_mesh_flows,
    road_traffic_links,
    underground_passages,
    mobility_vehicles,
    vehicle_models,
    vehicle_recalls,
    mobility_links,
  };
}

export function materializeStationRidershipFlowRows(
  dynamicSnapshot?: DynamicMobilitySnapshotLike | null,
): Array<Record<string, unknown>> {
  if (!dynamicSnapshot || !Array.isArray(dynamicSnapshot.stationRidershipFlows)) return [];
  return dynamicSnapshot.stationRidershipFlows
    .filter((f) => f.kAnonymityMin >= 15 && f.individualTrackingForbidden === true)
    .map((f) => ({
      rid: f.rid,
      station_name_ja: f.stationNameJa,
      operator_rid: f.operatorRid,
      daily_passengers_estimate: f.dailyPassengersEstimate,
      peak_hour_share_pct: f.peakHourSharePct,
      k_anonymity_min: f.kAnonymityMin,
      individual_tracking_forbidden: f.individualTrackingForbidden,
      epistemic_status: f.epistemicStatus,
    }));
}
