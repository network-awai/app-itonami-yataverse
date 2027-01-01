// AWAI-5109 + AWAI-5134: Pure Client Web Worker SQL tables for Phase 6B Tokyo & Phase 7B
// Worldwide 6-City selected single-building BIM & 9-domain lifecycle ontology (8 relational
// building tables + global_regions hydrated strictly from verified same-origin /ipfs/<cid>
// packs; ZERO server SQL calls).
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
import type {
  BuildingContractRecord,
  BuildingEquipmentAsset,
  BuildingInsuranceRecord,
  SingleBuildingBimPackPayload,
  StatutoryInspectionKind,
  StatutoryInspectionRecord,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  GLOBAL_FLAGSHIP_REGIONS,
  type GlobalBuildingRecord,
  type GlobalEquipmentAsset,
  type GlobalInsuranceRecord,
  type GlobalStatutoryInspectionRecord,
} from '../../../ontology/sub-earth/global-building-twin-ontology.mts';

export const BUILDING_BIM_SQL_TABLES = Object.freeze([
  'bim_storeys',
  'bim_elements',
  'bim_mep_equipment',
  'bim_contracts',
  'bim_insurance_policies',
  'bim_statutory_inspections',
  'bim_lifecycle_nodes',
  'bim_lifecycle_edges',
] as const);

export const GLOBAL_BIM_SQL_TABLES = Object.freeze([
  ...BUILDING_BIM_SQL_TABLES,
  'global_regions',
] as const);

export type BuildingBimSqlTableName = (typeof BUILDING_BIM_SQL_TABLES)[number];
export type GlobalBimSqlTableName = (typeof GLOBAL_BIM_SQL_TABLES)[number];

export interface BuildingBimSqlInput {
  readonly buildingBimPack?: SingleBuildingBimPackPayload | null;
  readonly buildingBimPacks?: readonly SingleBuildingBimPackPayload[];
  readonly globalBuildingRecord?: GlobalBuildingRecord | null;
  readonly globalBuildingRecords?: readonly GlobalBuildingRecord[];
}

export interface BuildingBimSqlRows {
  readonly bim_storeys: Array<Record<string, unknown>>;
  readonly bim_elements: Array<Record<string, unknown>>;
  readonly bim_mep_equipment: Array<Record<string, unknown>>;
  readonly bim_contracts: Array<Record<string, unknown>>;
  readonly bim_insurance_policies: Array<Record<string, unknown>>;
  readonly bim_statutory_inspections: Array<Record<string, unknown>>;
  readonly bim_lifecycle_nodes: Array<Record<string, unknown>>;
  readonly bim_lifecycle_edges: Array<Record<string, unknown>>;
  readonly global_regions: Array<Record<string, unknown>>;
}

export interface BuildingBimSqlPreset {
  readonly id: string;
  readonly label: string;
  readonly sql: string;
}

export const BUILDING_BIM_SQL_PRESETS: readonly BuildingBimSqlPreset[] = Object.freeze([
  Object.freeze({
    id: 'bim-8hop-mep-inspection-insurance',
    label: '8-Hop 写真BIM→設備(UNSPSC)→保守・12条点検→契約→保険・法令',
    sql: 'SELECT e.building_id, e.label_ja AS equipment_ja, e.unspsc_code, e.manufacturer_name_ja, e.manufacturer_jcn AS nta_jcn, e.floor_location, e.inspection_overdue, i.article_ref AS inspection_article, i.law_short_name, i.law_id, i.status_label AS inspection_status, c.visibility_tier AS contract_tier, p.label_ja AS insurance_policy, p.excludes_uninspected_equipment FROM bim_mep_equipment e JOIN bim_statutory_inspections i ON e.linked_inspection_id = i.inspection_id LEFT JOIN bim_contracts c ON e.linked_contract_id = c.contract_id LEFT JOIN bim_insurance_policies p ON e.linked_policy_id = p.policy_id ORDER BY e.inspection_overdue DESC, e.asset_id ASC',
  }),
  Object.freeze({
    id: 'bim-3tier-contracts-e2ee-pml',
    label: '3層契約境界 (Public/Hypothesis/E2EE) & 保険 PML 一覧',
    sql: 'SELECT c.building_id, c.label_ja AS contract_ja, c.visibility_tier, c.public_summary_only, c.contains_raw_contract_text, c.dek_key_ref, c.private_pack_cid, p.label_ja AS linked_insurance, p.insurer_name_ja, p.excludes_uninspected_equipment, p.covers_flood, p.covers_business_interruption, p.pml_percent FROM bim_contracts c LEFT JOIN bim_insurance_policies p ON c.linked_policy_id = p.policy_id ORDER BY c.visibility_tier DESC, c.contract_id ASC',
  }),
]);

export const GLOBAL_BIM_SQL_PRESETS: readonly BuildingBimSqlPreset[] = Object.freeze([
  Object.freeze({
    id: 'global-bim-8hop-lei-statute-insurance',
    label: '8-Hop Global BIM → MEP (UNSPSC) → GLEIF LEI → Statutory Inspection → Contract & Insurance',
    sql: 'SELECT e.jurisdiction, e.building_id, e.label_en AS equipment, e.unspsc_code, e.manufacturer_name_ja AS manufacturer, e.gleif_lei, e.inspection_overdue, i.law_id AS statute_code, i.status_label AS inspection_status, c.visibility_tier AS contract_tier, p.label_ja AS insurance_policy, p.excludes_uninspected_equipment FROM bim_mep_equipment e JOIN bim_statutory_inspections i ON e.linked_inspection_id = i.inspection_id LEFT JOIN bim_contracts c ON e.linked_contract_id = c.contract_id LEFT JOIN bim_insurance_policies p ON e.linked_policy_id = p.policy_id ORDER BY e.inspection_overdue DESC, e.asset_id ASC',
  }),
  Object.freeze({
    id: 'global-bim-e2ee-contracts-pml',
    label: 'Global 3-Tier E2EE Vault & Insurer GLEIF LEI / PML',
    sql: 'SELECT c.jurisdiction, c.building_id, c.label_ja AS contract_summary, c.visibility_tier, c.contains_raw_contract_text, c.dek_key_ref, p.insurer_name_ja AS insurer, p.insurer_gleif_lei AS insurer_lei, p.excludes_uninspected_equipment, p.covers_flood, p.pml_percent FROM bim_contracts c LEFT JOIN bim_insurance_policies p ON c.linked_policy_id = p.policy_id ORDER BY c.visibility_tier DESC, c.contract_id ASC',
  }),
  Object.freeze({
    id: 'global-6-flagship-regions-index',
    label: '6 Flagship World Cities · Codes & Registries (global_regions)',
    sql: 'SELECT region_id, country_iso2, city_name_en, currency, building_count, weather_provider, corporate_registry, building_code_frame FROM global_regions ORDER BY region_id ASC',
  }),
]);

const REGION_JURISDICTION_MAP: Readonly<Record<string, string>> = Object.freeze({
  'jp-tokyo-marunouchi': 'JP',
  'us-nyc-midtown': 'US-NYC',
  'gb-london-city': 'GB-ENG',
  'fr-paris-ladefense': 'FR-EU',
  'sg-singapore-marina': 'SG',
  'au-sydney-cbd': 'AU-NSW',
});

function pickPolicyIdForEquipment(
  category: BuildingEquipmentAsset['category'],
  policies: readonly { readonly policyId: string; readonly kind: BuildingInsuranceRecord['kind'] }[],
): string | null {
  const byKind = (kind: BuildingInsuranceRecord['kind']) =>
    policies.find((p) => p.kind === kind)?.policyId ?? null;
  if (category === 'elevator') return byKind('elevator-liability') ?? byKind('facility-liability');
  if (category === 'cubicle-power' || category === 'backup-generator') {
    return byKind('machinery-breakdown') ?? byKind('fire-all-risk');
  }
  if (category === 'fire-suppression') return byKind('fire-all-risk');
  if (category === 'hvac-chiller' || category === 'dhc-heat') {
    return byKind('machinery-breakdown') ?? byKind('fire-all-risk');
  }
  if (category === 'water-pump') return byKind('fire-all-risk');
  if (category === 'telecom-mdf') return byKind('cyber-bems-ot') ?? byKind('machinery-breakdown');
  return policies[0]?.policyId ?? null;
}

function pickContractIdForEquipment(
  category: BuildingEquipmentAsset['category'],
  contracts: readonly BuildingContractRecord[],
): string | null {
  const byForm = (form: BuildingContractRecord['form']) =>
    contracts.find((c) => c.form === form)?.contractId ?? null;
  if (category === 'elevator') return byForm('pog-maintenance') ?? byForm('fm-full-maintenance');
  if (category === 'dhc-heat') return byForm('ppa-energy') ?? byForm('fm-full-maintenance');
  return byForm('fm-full-maintenance') ?? contracts[0]?.contractId ?? null;
}

function pickPolicyIdForContract(
  contract: BuildingContractRecord,
  policies: readonly { readonly policyId: string; readonly kind: BuildingInsuranceRecord['kind'] }[],
): string | null {
  const byKind = (kind: BuildingInsuranceRecord['kind']) =>
    policies.find((p) => p.kind === kind)?.policyId ?? null;
  if (contract.form === 'pog-maintenance') return byKind('elevator-liability') ?? byKind('machinery-breakdown');
  if (contract.form === 'design-build' || contract.form === 'lump-sum-construction' || contract.form === 'cm-contract') {
    return byKind('car-ear-construction') ?? byKind('defect-warranty');
  }
  if (contract.form === 'master-lease-passthrough' || contract.form === 'master-lease-guaranteed') {
    return byKind('business-interruption') ?? byKind('fire-all-risk');
  }
  if (contract.form === 'ordinary-lease' || contract.form === 'fixed-term-lease') {
    return contract.visibilityTier === 'private-e2ee'
      ? byKind('business-interruption') ?? byKind('fire-all-risk')
      : byKind('earthquake-extension') ?? byKind('fire-all-risk');
  }
  if (contract.form === 'ppa-energy') return byKind('machinery-breakdown') ?? byKind('car-ear-construction');
  return byKind('facility-liability') ?? policies[0]?.policyId ?? null;
}

function pickTokyoInspectionId(
  kind: StatutoryInspectionKind,
  inspections: readonly StatutoryInspectionRecord[],
): string | null {
  return inspections.find((i) => i.kind === kind)?.inspectionId ?? inspections[0]?.inspectionId ?? null;
}

function pickGlobalInspectionId(
  asset: GlobalEquipmentAsset,
  inspections: readonly GlobalStatutoryInspectionRecord[],
): string | null {
  const exact = inspections.find((i) => i.statuteId === asset.localStatutoryCodeRef);
  if (exact) return exact.inspectionId;
  if (asset.category === 'elevator') {
    return inspections.find((i) => i.inspectionId.includes('lift') || i.inspectionId.includes('elev'))?.inspectionId
      ?? inspections[0]?.inspectionId ?? null;
  }
  if (asset.category === 'fire-suppression') {
    return inspections.find((i) => i.inspectionId.includes('fire'))?.inspectionId
      ?? inspections[0]?.inspectionId ?? null;
  }
  if (asset.category === 'hvac-chiller' || asset.category === 'dhc-heat') {
    return inspections.find((i) => i.inspectionId.includes('carbon') || i.inspectionId.includes('energy'))?.inspectionId
      ?? inspections[0]?.inspectionId ?? null;
  }
  return inspections[0]?.inspectionId ?? null;
}

function collectTokyoPacks(input: BuildingBimSqlInput): readonly SingleBuildingBimPackPayload[] {
  const out: SingleBuildingBimPackPayload[] = [];
  const seen = new Set<string>();
  const add = (p: SingleBuildingBimPackPayload | null | undefined) => {
    if (!p || typeof p !== 'object' || !p.buildingId || seen.has(p.buildingId)) return;
    seen.add(p.buildingId);
    out.push(p);
  };
  add(input.buildingBimPack);
  if (Array.isArray(input.buildingBimPacks)) {
    for (const p of input.buildingBimPacks) add(p);
  }
  return out;
}

function collectGlobalRecords(input: BuildingBimSqlInput): readonly GlobalBuildingRecord[] {
  const out: GlobalBuildingRecord[] = [];
  const seen = new Set<string>();
  const add = (b: GlobalBuildingRecord | null | undefined) => {
    if (!b || typeof b !== 'object' || !b.buildingId || seen.has(b.buildingId)) return;
    seen.add(b.buildingId);
    out.push(b);
  };
  add(input.globalBuildingRecord);
  if (Array.isArray(input.globalBuildingRecords)) {
    for (const b of input.globalBuildingRecords) add(b);
  }
  return out;
}

function nationalRegCode(org: {
  readonly jpNtaCorporateNumber13?: string;
  readonly secCik?: string;
  readonly ukCompaniesHouse?: string;
  readonly frSiren?: string;
  readonly sgUen?: string;
  readonly auAbn?: string;
}): string | null {
  return org.jpNtaCorporateNumber13
    ?? org.secCik
    ?? org.ukCompaniesHouse
    ?? org.frSiren
    ?? org.sgUen
    ?? org.auAbn
    ?? null;
}

export function materializeGlobalRegionsTable(): Array<Record<string, unknown>> {
  return GLOBAL_FLAGSHIP_REGIONS.map((r) => ({
    region_id: r.regionId,
    jurisdiction: REGION_JURISDICTION_MAP[r.regionId] ?? r.countryIso2,
    country_iso2: r.countryIso2,
    un_m49: r.unM49,
    city_name_en: r.cityNameEn,
    city_name_local: r.cityNameLocal,
    district_en: r.districtEn,
    currency: r.currency,
    lat: r.center.lat,
    lon: r.center.lon,
    h3_index: r.h3Index,
    timezone: r.timezone,
    building_code_frame: r.buildingCodeFrame,
    hazard_framework: r.hazardFramework,
    corporate_registry: r.corporateRegistry,
    land_registry: r.landRegistry,
    weather_provider: r.weatherProvider,
    building_count: r.buildingIds.length,
    reuses_phase6_tokyo: r.reusesPhase6TokyoBlocks,
  }));
}

export function materializeBuildingBimSqlTables(
  input: BuildingBimSqlInput = {},
): BuildingBimSqlRows {
  const tokyoPacks = collectTokyoPacks(input);
  const globalRecords = collectGlobalRecords(input);
  const bim_storeys: Array<Record<string, unknown>> = [];
  const bim_elements: Array<Record<string, unknown>> = [];
  const bim_mep_equipment: Array<Record<string, unknown>> = [];
  const bim_contracts: Array<Record<string, unknown>> = [];
  const bim_insurance_policies: Array<Record<string, unknown>> = [];
  const bim_statutory_inspections: Array<Record<string, unknown>> = [];
  const bim_lifecycle_nodes: Array<Record<string, unknown>> = [];
  const bim_lifecycle_edges: Array<Record<string, unknown>> = [];
  const global_regions = materializeGlobalRegionsTable();

  for (const pack of tokyoPacks) {
    const statuteShortByLawId = new Map<string, string>();
    for (const st of pack.statutes ?? []) {
      statuteShortByLawId.set(st.lawId, st.shortName);
    }

    for (const s of pack.bimStoreys ?? []) {
      bim_storeys.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        building_id: pack.buildingId,
        slice_id: `${pack.buildingId}:${s.sliceId}`,
        tier_key: s.sliceId,
        label_ja: s.labelJa,
        label_en: s.labelEn,
        floor_range: s.floorRange,
        floor_count: s.floorCount,
        elevation_min_m: s.elevationMinM,
        elevation_max_m: s.elevationMaxM,
        tier_kind: s.tierKind,
        estimated_floor_plate_sqm: s.estimatedFloorPlateSqm,
        curtain_wall_wwr_pct: s.curtainWallWwrPct,
        epistemic_status: s.epistemicStatus,
        observed_promotion_forbidden: s.observedPromotionForbidden,
      });
    }

    for (const el of pack.bimElements ?? []) {
      bim_elements.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        element_id: el.elementId,
        building_id: el.buildingId,
        ifc_class: el.ifcClass,
        brick_class: el.brickClass ?? null,
        label_ja: el.labelJa,
        label_en: el.labelEn,
        visibility_tier: el.visibilityTier,
        epistemic_status: el.epistemicStatus,
        observed_promotion_forbidden: el.observedPromotionForbidden,
        confidence: el.confidence ?? null,
        falsifier_count: el.falsifiers?.length ?? 0,
        prompt_sha256: el.promptSha256 ?? null,
        source_photo_license_verified: el.sourcePhotoLicenseVerified,
        commercial_ok: el.commercialOk,
      });
    }

    for (const eq of pack.equipmentAssets ?? []) {
      bim_mep_equipment.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        asset_id: eq.assetId,
        building_id: eq.buildingId,
        label_ja: eq.labelJa,
        label_en: eq.labelEn,
        category: eq.category,
        brick_class: eq.brickClass,
        unspsc_code: eq.unspscCode,
        manufacturer_name_ja: eq.manufacturerNameJa,
        manufacturer_jcn: eq.manufacturerCorporateNumber ?? null,
        gleif_lei: null,
        floor_location: eq.floorLocation,
        useful_life_years: eq.usefulLifeYears,
        backup_fuel_hours: eq.backupFuelHours ?? null,
        active_recall_notice_id: eq.activeRecallNoticeId ?? null,
        statutory_inspection_kind: eq.statutoryInspectionKind,
        next_inspection_due_iso: eq.nextInspectionDueIso ?? null,
        inspection_overdue: eq.inspectionOverdue,
        epistemic_status: eq.epistemicStatus,
        linked_inspection_id: pickTokyoInspectionId(eq.statutoryInspectionKind, pack.statutoryInspections ?? []),
        linked_contract_id: pickContractIdForEquipment(eq.category, pack.contracts ?? []),
        linked_policy_id: pickPolicyIdForEquipment(eq.category, pack.insurancePolicies ?? []),
      });
    }

    for (const c of pack.contracts ?? []) {
      bim_contracts.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        contract_id: c.contractId,
        building_id: c.buildingId,
        label_ja: c.labelJa,
        form: c.form,
        visibility_tier: c.visibilityTier,
        public_summary_only: c.publicSummaryOnly,
        contains_raw_contract_text: c.containsRawContractText,
        private_pack_cid: c.privatePackCid ?? null,
        dek_key_ref: c.dekKeyRef ?? null,
        force_majeure_rent_relief: c.forceMajeureRentRelief === true,
        maintenance_sla_hours: c.maintenanceSlaHours ?? null,
        term_band_summary: c.termBandSummary,
        linked_policy_id: pickPolicyIdForContract(c, pack.insurancePolicies ?? []),
      });
    }

    for (const p of pack.insurancePolicies ?? []) {
      bim_insurance_policies.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        policy_id: p.policyId,
        building_id: p.buildingId,
        label_ja: p.labelJa,
        kind: p.kind,
        visibility_tier: p.visibilityTier,
        insurer_name_ja: p.insurerNameJa,
        insurer_jcn: p.insurerCorporateNumber13 ?? null,
        insurer_gleif_lei: null,
        excludes_uninspected_equipment: p.excludesUninspectedEquipment,
        pml_percent: p.pmlPercent ?? null,
        covers_flood: p.coversFlood,
        covers_business_interruption: p.coversBusinessInterruption,
        hazard_note_ja: p.hazardNoteJa,
      });
    }

    for (const insp of pack.statutoryInspections ?? []) {
      bim_statutory_inspections.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        inspection_id: insp.inspectionId,
        building_id: pack.buildingId,
        kind: insp.kind,
        law_id: insp.lawId,
        law_short_name: statuteShortByLawId.get(insp.lawId) ?? insp.lawId,
        article_ref: insp.articleRef,
        label_ja: insp.labelJa,
        frequency_label: insp.frequencyLabel,
        status_label: insp.statusLabel,
        epistemic_status: insp.epistemicStatus,
      });
    }

    for (const n of pack.lifecycleGraph?.nodes ?? []) {
      bim_lifecycle_nodes.push({
        region_id: 'jp-tokyo-marunouchi',
        jurisdiction: 'JP',
        rid: n.rid,
        building_id: pack.buildingId,
        domain: n.domain,
        kotoba_type: n.kotobaType,
        label_ja: n.labelJa,
        label_en: n.labelEn,
        visibility_tier: n.visibilityTier,
        epistemic_status: n.epistemicStatus,
        corporate_number: n.corporateNumber ?? null,
        gleif_lei: null,
        unspsc_code: n.unspscCode ?? null,
        law_id: n.lawId ?? null,
        article_ref: n.articleRef ?? null,
        pii_excluded: n.piiExcluded,
      });
    }

    for (const e of pack.lifecycleGraph?.edges ?? []) {
      bim_lifecycle_edges.push({
        region_id: 'jp-tokyo-marunouchi',
        id: e.id,
        building_id: pack.buildingId,
        from_rid: e.fromRid,
        to_rid: e.toRid,
        link_type: e.linkType,
        relation_kind: e.relationKind,
        label_ja: e.labelJa,
        epistemic_status: e.epistemicStatus,
      });
    }
  }

  for (const b of globalRecords) {
    const jurisdiction = REGION_JURISDICTION_MAP[b.regionId] ?? b.statutes[0]?.jurisdiction ?? 'GLOBAL';
    const statuteTitleById = new Map<string, string>();
    for (const st of b.statutes ?? []) {
      statuteTitleById.set(st.statuteId, st.title);
    }

    for (const s of b.bimStoreys ?? []) {
      bim_storeys.push({
        region_id: b.regionId,
        jurisdiction,
        building_id: b.buildingId,
        slice_id: `${b.buildingId}:${s.sliceId}`,
        tier_key: s.sliceId,
        label_ja: s.labelJa,
        label_en: s.labelEn,
        floor_range: s.floorRange,
        floor_count: s.floorCount,
        elevation_min_m: s.elevationMinM,
        elevation_max_m: s.elevationMaxM,
        tier_kind: s.tierKind,
        estimated_floor_plate_sqm: s.estimatedFloorPlateSqm,
        curtain_wall_wwr_pct: s.curtainWallWwrPct,
        epistemic_status: s.epistemicStatus,
        observed_promotion_forbidden: s.observedPromotionForbidden,
      });
    }

    for (const el of b.bimElements ?? []) {
      bim_elements.push({
        region_id: b.regionId,
        jurisdiction,
        element_id: el.elementId,
        building_id: el.buildingId,
        ifc_class: el.ifcClass,
        brick_class: el.brickClass ?? null,
        label_ja: el.labelJa,
        label_en: el.labelEn,
        visibility_tier: el.visibilityTier,
        epistemic_status: el.epistemicStatus,
        observed_promotion_forbidden: el.observedPromotionForbidden,
        confidence: el.confidence ?? null,
        falsifier_count: el.falsifiers?.length ?? 0,
        prompt_sha256: el.promptSha256 ?? null,
        source_photo_license_verified: el.sourcePhotoLicenseVerified,
        commercial_ok: el.commercialOk,
      });
    }

    for (const eq of b.equipmentAssets ?? []) {
      bim_mep_equipment.push({
        region_id: b.regionId,
        jurisdiction,
        asset_id: eq.assetId,
        building_id: eq.buildingId,
        label_ja: eq.labelEn,
        label_en: eq.labelEn,
        category: eq.category,
        brick_class: eq.brickClass,
        unspsc_code: eq.unspscCode,
        manufacturer_name_ja: eq.manufacturer.legalName,
        manufacturer_jcn: nationalRegCode(eq.manufacturer),
        gleif_lei: eq.manufacturer.lei,
        floor_location: eq.floorLocation,
        useful_life_years: eq.usefulLifeYears,
        backup_fuel_hours: eq.backupFuelHours ?? null,
        active_recall_notice_id: eq.activeRecallNoticeId ?? null,
        statutory_inspection_kind: eq.localStatutoryCodeRef,
        next_inspection_due_iso: eq.nextInspectionDueIso,
        inspection_overdue: eq.inspectionOverdue,
        epistemic_status: eq.epistemicStatus,
        linked_inspection_id: pickGlobalInspectionId(eq, b.statutoryInspections ?? []),
        linked_contract_id: pickContractIdForEquipment(eq.category, b.contracts ?? []),
        linked_policy_id: pickPolicyIdForEquipment(eq.category, b.insurancePolicies ?? []),
      });
    }

    for (const c of b.contracts ?? []) {
      bim_contracts.push({
        region_id: b.regionId,
        jurisdiction,
        contract_id: c.contractId,
        building_id: c.buildingId,
        label_ja: c.labelJa,
        form: c.form,
        visibility_tier: c.visibilityTier,
        public_summary_only: c.publicSummaryOnly,
        contains_raw_contract_text: c.containsRawContractText,
        private_pack_cid: c.privatePackCid ?? null,
        dek_key_ref: c.dekKeyRef ?? null,
        force_majeure_rent_relief: c.forceMajeureRentRelief === true,
        maintenance_sla_hours: c.maintenanceSlaHours ?? null,
        term_band_summary: c.termBandSummary,
        linked_policy_id: pickPolicyIdForContract(c, b.insurancePolicies ?? []),
      });
    }

    for (const p of (b.insurancePolicies ?? []) as readonly GlobalInsuranceRecord[]) {
      bim_insurance_policies.push({
        region_id: b.regionId,
        jurisdiction,
        policy_id: p.policyId,
        building_id: p.buildingId,
        label_ja: p.labelEn,
        kind: p.kind,
        visibility_tier: p.visibilityTier,
        insurer_name_ja: p.insurer.legalName,
        insurer_jcn: nationalRegCode(p.insurer),
        insurer_gleif_lei: p.insurer.lei,
        excludes_uninspected_equipment: p.excludesUninspectedEquipment,
        pml_percent: p.pmlPercent ?? null,
        covers_flood: p.coversFlood,
        covers_business_interruption: p.coversBusinessInterruption,
        hazard_note_ja: p.hazardNoteEn,
      });
    }

    for (const insp of b.statutoryInspections ?? []) {
      bim_statutory_inspections.push({
        region_id: b.regionId,
        jurisdiction,
        inspection_id: insp.inspectionId,
        building_id: b.buildingId,
        kind: insp.statuteId,
        law_id: insp.statuteId,
        law_short_name: statuteTitleById.get(insp.statuteId) ?? insp.statuteId,
        article_ref: insp.provisionRef,
        label_ja: insp.labelEn,
        frequency_label: insp.frequencyLabel,
        status_label: insp.statusLabel,
        epistemic_status: insp.epistemicStatus,
      });
    }

    for (const n of b.lifecycleGraph?.nodes ?? []) {
      const leiMatch = typeof n.summary === 'string' ? /\b[0-9A-Z]{18}[0-9]{2}\b/.exec(n.summary)?.[0] ?? null : null;
      bim_lifecycle_nodes.push({
        region_id: b.regionId,
        jurisdiction,
        rid: n.rid,
        building_id: b.buildingId,
        domain: n.domain,
        kotoba_type: n.kotobaType,
        label_ja: n.labelJa,
        label_en: n.labelEn,
        visibility_tier: n.visibilityTier,
        epistemic_status: n.epistemicStatus,
        corporate_number: n.corporateNumber ?? null,
        gleif_lei: leiMatch,
        unspsc_code: n.unspscCode ?? null,
        law_id: n.lawId ?? null,
        article_ref: n.articleRef ?? null,
        pii_excluded: n.piiExcluded,
      });
    }

    for (const e of b.lifecycleGraph?.edges ?? []) {
      bim_lifecycle_edges.push({
        region_id: b.regionId,
        id: e.id,
        building_id: b.buildingId,
        from_rid: e.fromRid,
        to_rid: e.toRid,
        link_type: e.linkType,
        relation_kind: e.relationKind,
        label_ja: e.labelJa,
        epistemic_status: e.epistemicStatus,
      });
    }
  }

  return {
    bim_storeys,
    bim_elements,
    bim_mep_equipment,
    bim_contracts,
    bim_insurance_policies,
    bim_statutory_inspections,
    bim_lifecycle_nodes,
    bim_lifecycle_edges,
    global_regions,
  };
}
