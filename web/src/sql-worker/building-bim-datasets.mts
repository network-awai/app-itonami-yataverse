// AWAI-5109: Pure Client Web Worker SQL tables for Phase 6B selected single-building
// BIM & 9-domain building lifecycle ontology (8 relational tables hydrated strictly from
// the verified same-origin /ipfs/<cid> building pack; ZERO server SQL calls).
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
import type {
  BuildingContractRecord,
  BuildingEquipmentAsset,
  BuildingInsuranceRecord,
  SingleBuildingBimPackPayload,
  StatutoryInspectionKind,
  StatutoryInspectionRecord,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';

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

export type BuildingBimSqlTableName = (typeof BUILDING_BIM_SQL_TABLES)[number];

export interface BuildingBimSqlInput {
  readonly buildingBimPack?: SingleBuildingBimPackPayload | null;
  readonly buildingBimPacks?: readonly SingleBuildingBimPackPayload[];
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

function pickPolicyIdForEquipment(
  asset: BuildingEquipmentAsset,
  policies: readonly BuildingInsuranceRecord[],
): string | null {
  const byKind = (kind: BuildingInsuranceRecord['kind']) =>
    policies.find((p) => p.kind === kind)?.policyId ?? null;
  if (asset.category === 'elevator') return byKind('elevator-liability') ?? byKind('facility-liability');
  if (asset.category === 'cubicle-power' || asset.category === 'backup-generator') {
    return byKind('machinery-breakdown') ?? byKind('fire-all-risk');
  }
  if (asset.category === 'fire-suppression') return byKind('fire-all-risk');
  if (asset.category === 'hvac-chiller' || asset.category === 'dhc-heat') {
    return byKind('machinery-breakdown') ?? byKind('fire-all-risk');
  }
  if (asset.category === 'water-pump') return byKind('fire-all-risk');
  if (asset.category === 'telecom-mdf') return byKind('cyber-bems-ot') ?? byKind('machinery-breakdown');
  return policies[0]?.policyId ?? null;
}

function pickContractIdForEquipment(
  asset: BuildingEquipmentAsset,
  contracts: readonly BuildingContractRecord[],
): string | null {
  const byForm = (form: BuildingContractRecord['form']) =>
    contracts.find((c) => c.form === form)?.contractId ?? null;
  if (asset.category === 'elevator') return byForm('pog-maintenance') ?? byForm('fm-full-maintenance');
  if (asset.category === 'dhc-heat') return byForm('ppa-energy') ?? byForm('fm-full-maintenance');
  return byForm('fm-full-maintenance') ?? contracts[0]?.contractId ?? null;
}

function pickPolicyIdForContract(
  contract: BuildingContractRecord,
  policies: readonly BuildingInsuranceRecord[],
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

function pickInspectionId(
  kind: StatutoryInspectionKind,
  inspections: readonly StatutoryInspectionRecord[],
): string | null {
  return inspections.find((i) => i.kind === kind)?.inspectionId ?? inspections[0]?.inspectionId ?? null;
}

function collectPacks(input: BuildingBimSqlInput): readonly SingleBuildingBimPackPayload[] {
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

export function materializeBuildingBimSqlTables(
  input: BuildingBimSqlInput = {},
): BuildingBimSqlRows {
  const packs = collectPacks(input);
  const bim_storeys: Array<Record<string, unknown>> = [];
  const bim_elements: Array<Record<string, unknown>> = [];
  const bim_mep_equipment: Array<Record<string, unknown>> = [];
  const bim_contracts: Array<Record<string, unknown>> = [];
  const bim_insurance_policies: Array<Record<string, unknown>> = [];
  const bim_statutory_inspections: Array<Record<string, unknown>> = [];
  const bim_lifecycle_nodes: Array<Record<string, unknown>> = [];
  const bim_lifecycle_edges: Array<Record<string, unknown>> = [];

  for (const pack of packs) {
    const statuteShortByLawId = new Map<string, string>();
    for (const st of pack.statutes ?? []) {
      statuteShortByLawId.set(st.lawId, st.shortName);
    }

    for (const s of pack.bimStoreys ?? []) {
      bim_storeys.push({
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
        asset_id: eq.assetId,
        building_id: eq.buildingId,
        label_ja: eq.labelJa,
        label_en: eq.labelEn,
        category: eq.category,
        brick_class: eq.brickClass,
        unspsc_code: eq.unspscCode,
        manufacturer_name_ja: eq.manufacturerNameJa,
        manufacturer_jcn: eq.manufacturerCorporateNumber ?? null,
        floor_location: eq.floorLocation,
        useful_life_years: eq.usefulLifeYears,
        backup_fuel_hours: eq.backupFuelHours ?? null,
        active_recall_notice_id: eq.activeRecallNoticeId ?? null,
        statutory_inspection_kind: eq.statutoryInspectionKind,
        next_inspection_due_iso: eq.nextInspectionDueIso ?? null,
        inspection_overdue: eq.inspectionOverdue,
        epistemic_status: eq.epistemicStatus,
        linked_inspection_id: pickInspectionId(eq.statutoryInspectionKind, pack.statutoryInspections ?? []),
        linked_contract_id: pickContractIdForEquipment(eq, pack.contracts ?? []),
        linked_policy_id: pickPolicyIdForEquipment(eq, pack.insurancePolicies ?? []),
      });
    }

    for (const c of pack.contracts ?? []) {
      bim_contracts.push({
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
        policy_id: p.policyId,
        building_id: p.buildingId,
        label_ja: p.labelJa,
        kind: p.kind,
        visibility_tier: p.visibilityTier,
        insurer_name_ja: p.insurerNameJa,
        insurer_jcn: p.insurerCorporateNumber13 ?? null,
        excludes_uninspected_equipment: p.excludesUninspectedEquipment,
        pml_percent: p.pmlPercent ?? null,
        covers_flood: p.coversFlood,
        covers_business_interruption: p.coversBusinessInterruption,
        hazard_note_ja: p.hazardNoteJa,
      });
    }

    for (const insp of pack.statutoryInspections ?? []) {
      bim_statutory_inspections.push({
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
        rid: n.rid,
        building_id: pack.buildingId,
        domain: n.domain,
        kotoba_type: n.kotobaType,
        label_ja: n.labelJa,
        label_en: n.labelEn,
        visibility_tier: n.visibilityTier,
        epistemic_status: n.epistemicStatus,
        corporate_number: n.corporateNumber ?? null,
        unspsc_code: n.unspscCode ?? null,
        law_id: n.lawId ?? null,
        article_ref: n.articleRef ?? null,
        pii_excluded: n.piiExcluded,
      });
    }

    for (const e of pack.lifecycleGraph?.edges ?? []) {
      bim_lifecycle_edges.push({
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

  return {
    bim_storeys,
    bim_elements,
    bim_mep_equipment,
    bim_contracts,
    bim_insurance_policies,
    bim_statutory_inspections,
    bim_lifecycle_nodes,
    bim_lifecycle_edges,
  };
}
