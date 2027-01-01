// AWAI-5108: Pure Phase 6A contracts for Tokyo Station 3-building public-photo BIM
// and 9-domain building lifecycle ontology (IFC 4.3, Brick Schema, UNSPSC v26,
// MLIT PLATEAU, e-Gov Law API, NTA 13-digit corporate numbers, JSIC).
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.
// Proposal-only what-if; never grants authority; fail-closed epistemic/PII/E2EE validators.
import { isValidNtaCorporateNumber } from './tokyo-station-ontology.mts';

export const BUILDING_BIM_MANIFEST_SCHEMA = 'yataverse.sub-earth-building-bim-manifest/v1' as const;
export const BUILDING_BIM_INDEX_SCHEMA = 'yataverse.sub-earth-buildings-index/v1' as const;
export const BUILDING_BIM_PACK_SCHEMA = 'yataverse.sub-earth-building-bim-pack/v1' as const;
export const BUILDING_LIFECYCLE_GRAPH_SCHEMA = 'yataverse.sub-earth-building-lifecycle-graph/v1' as const;

export const MAX_BUILDINGS_INDEX_GZIP_BYTES = 4 * 1024;
export const MAX_BUILDING_BIM_PACK_GZIP_BYTES = 64 * 1024;

export const PHASE6_PILOT_BUILDING_IDS = Object.freeze([
  'marunouchi-building',
  'jp-tower-kitte',
  'grantokyo-north-tower',
] as const);
export type PilotBuildingId = (typeof PHASE6_PILOT_BUILDING_IDS)[number];

export const PHASE6_MURAKUMO_BIM_PROMPT_SHA256 =
  '03501af7002e619262a6da9a82715477e542fb19efcda98594c996a7b2be4b52' as const;

// Exact 9 building lifecycle domain IDs matching public @itonami/series-app/digital-twin-views
export const BUILDING_LIFECYCLE_DOMAINS = Object.freeze([
  'bim-structure',
  'mep-equipment',
  'aec-supply-chain',
  'land-valuation-rights',
  'property-management-maintenance',
  'tenant-occupancy',
  'contracts-leases-sla',
  'insurance-hazard-pml',
  'esg-statutes',
] as const);
export type BuildingLifecycleDomainId = (typeof BUILDING_LIFECYCLE_DOMAINS)[number];

export type DataVisibilityTier = 'observed-public' | 'hypothesis-public' | 'private-e2ee';

export type OwnerEntityKind =
  | 'corporate-nta'
  | 'j-reit-trust'
  | 'public-authority'
  | 'natural-person-redacted';

export type ContractFormKind =
  | 'ordinary-lease'
  | 'fixed-term-lease'
  | 'temporary-use'
  | 'master-lease-passthrough'
  | 'master-lease-guaranteed'
  | 'fixed-term-land-lease'
  | 'lump-sum-construction'
  | 'design-build'
  | 'cm-contract'
  | 'fm-full-maintenance'
  | 'pog-maintenance'
  | 'pfi-designated-manager'
  | 'ppa-energy';

export type InsurancePolicyKind =
  | 'fire-all-risk'
  | 'earthquake-extension'
  | 'parametric-disaster'
  | 'facility-liability'
  | 'elevator-liability'
  | 'machinery-breakdown'
  | 'car-ear-construction'
  | 'business-interruption'
  | 'defect-warranty'
  | 'cyber-bems-ot';

export type StatutoryInspectionKind =
  | 'bsa-art12-building'
  | 'bsa-art12-equipment'
  | 'bsa-art12-fire-door'
  | 'bsa-art12-elevator'
  | 'fire-act-art17-3-3'
  | 'electricity-business-act'
  | 'building-sanitation-act'
  | 'energy-conservation-act'
  | 'fluorocarbon-act';

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export interface BuildingStatuteCatalogEntry {
  readonly key: string;
  readonly lawId: string;
  readonly lawName: string;
  readonly lawNo: string;
  readonly shortName: string;
  readonly relevantArticles: string;
}

// All 19 e-Gov LawIds live-verified against https://laws.e-gov.go.jp/api/1/lawlists/1
export const JP_BUILDING_LIFECYCLE_STATUTES: readonly BuildingStatuteCatalogEntry[] = Object.freeze([
  Object.freeze({ key: 'buildingStandardsAct', lawId: '325AC0000000201', lawName: '建築基準法', lawNo: '昭和二十五年法律第二百一号', shortName: '建築基準法', relevantArticles: '第6条・第12条・第20条・第34条' }),
  Object.freeze({ key: 'fireServiceAct', lawId: '323AC1000000186', lawName: '消防法', lawNo: '昭和二十三年法律第百八十六号', shortName: '消防法', relevantArticles: '第8条・第17条・第17条の3の3' }),
  Object.freeze({ key: 'cityPlanningAct', lawId: '343AC0000000100', lawName: '都市計画法', lawNo: '昭和四十三年法律第百号', shortName: '都市計画法', relevantArticles: '第8条・第29条・第58条の2' }),
  Object.freeze({ key: 'landAndBuildingLeaseAct', lawId: '403AC0000000090', lawName: '借地借家法', lawNo: '平成三年法律第九十号', shortName: '借地借家法', relevantArticles: '第22条・第26条・第38条' }),
  Object.freeze({ key: 'unitOwnershipAct', lawId: '337AC0000000069', lawName: '建物の区分所有等に関する法律', lawNo: '昭和三十七年法律第六十九号', shortName: '区分所有法', relevantArticles: '第3条・第17条・第30条' }),
  Object.freeze({ key: 'realEstateBrokerageAct', lawId: '327AC1000000176', lawName: '宅地建物取引業法', lawNo: '昭和二十七年法律第百七十六号', shortName: '宅建業法', relevantArticles: '第35条・第37条' }),
  Object.freeze({ key: 'constructionBusinessAct', lawId: '324AC0000000100', lawName: '建設業法', lawNo: '昭和二十四年法律第百号', shortName: '建設業法', relevantArticles: '第3条・第19条・第26条' }),
  Object.freeze({ key: 'insuranceBusinessAct', lawId: '407AC0000000105', lawName: '保険業法', lawNo: '平成七年法律第百五号', shortName: '保険業法', relevantArticles: '第3条・第294条' }),
  Object.freeze({ key: 'insuranceAct', lawId: '420AC0000000056', lawName: '保険法', lawNo: '平成二十年法律第五十六号', shortName: '保険法', relevantArticles: '第4条・第17条・第20条' }),
  Object.freeze({ key: 'civilCode', lawId: '129AC0000000089', lawName: '民法', lawNo: '明治二十九年法律第八十九号', shortName: '民法', relevantArticles: '第601条・第632条・第717条' }),
  Object.freeze({ key: 'electricityBusinessAct', lawId: '339AC0000000170', lawName: '電気事業法', lawNo: '昭和三十九年法律第百七十号', shortName: '電気事業法', relevantArticles: '第39条・第42条・第43条' }),
  Object.freeze({ key: 'buildingSanitationAct', lawId: '345AC1000000020', lawName: '建築物における衛生的環境の確保に関する法律', lawNo: '昭和四十五年法律第二十号', shortName: '建築物衛生法', relevantArticles: '第4条・第6条・第10条' }),
  Object.freeze({ key: 'energyConservationAct', lawId: '354AC0000000049', lawName: 'エネルギーの使用の合理化及び非化石エネルギーへの転換等に関する法律', lawNo: '昭和五十四年法律第四十九号', shortName: '省エネ法', relevantArticles: '第5条・第15条・第16条' }),
  Object.freeze({ key: 'fluorocarbonAct', lawId: '413AC1000000064', lawName: 'フロン類の使用の合理化及び管理の適正化に関する法律', lawNo: '平成十三年法律第六十四号', shortName: 'フロン排出抑制法', relevantArticles: '第16条・第39条' }),
  Object.freeze({ key: 'airPollutionControlAct', lawId: '343AC0000000097', lawName: '大気汚染防止法', lawNo: '昭和四十三年法律第九十七号', shortName: '大気汚染防止法', relevantArticles: '第18条の15（事前調査）' }),
  Object.freeze({ key: 'industrialSafetyHealthAct', lawId: '347AC0000000057', lawName: '労働安全衛生法', lawNo: '昭和四十七年法律第五十七号', shortName: '労働安全衛生法', relevantArticles: '第37条・第41条' }),
  Object.freeze({ key: 'barrierFreeAct', lawId: '418AC0000000091', lawName: '高齢者、障害者等の移動等の円滑化の促進に関する法律', lawNo: '平成十八年法律第九十一号', shortName: 'バリアフリー法', relevantArticles: '第14条・第17条' }),
  Object.freeze({ key: 'landscapeAct', lawId: '416AC0000000110', lawName: '景観法', lawNo: '平成十六年法律第百十号', shortName: '景観法', relevantArticles: '第16条・第19条' }),
  Object.freeze({ key: 'appiAct', lawId: '415AC0000000057', lawName: '個人情報の保護に関する法律', lawNo: '平成十五年法律第五十七号', shortName: '個人情報保護法', relevantArticles: '第2条・第18条・第23条' }),
]);

export const JP_BUILDING_LAW_IDS = Object.freeze({
  buildingStandardsAct: '325AC0000000201',
  fireServiceAct: '323AC1000000186',
  electricityBusinessAct: '339AC0000000170',
  constructionBusinessAct: '324AC0000000100',
  airPollutionControlAct: '343AC0000000097',
} as const);

// ── 9-Domain Structured Contracts ────────────────────────────────────────────

export interface BuildingPhotoSourceRef {
  readonly photoRefId: string;
  readonly title: string;
  readonly license: string;
  readonly sourceUrl: string;
  readonly captureYear: number;
  readonly elevationSide: 'east' | 'west' | 'north' | 'south' | 'corner';
  readonly sourcePhotoLicenseVerified: boolean;
  readonly commercialOk: boolean;
  readonly piiRedacted: boolean;
}

export interface BuildingStoreySlice {
  readonly sliceId: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly floorRange: string;
  readonly floorCount: number;
  readonly elevationMinM: number;
  readonly elevationMaxM: number;
  readonly tierKind: 'underground' | 'podium-retail' | 'mechanical-transfer' | 'office-tower' | 'rooftop-mech';
  readonly estimatedFloorPlateSqm: number;
  readonly curtainWallWwrPct: number | null;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotionForbidden: true;
}

export interface PhotoReconstructedBimElement {
  readonly elementId: string;
  readonly buildingId: string;
  readonly ifcClass:
    | 'IfcBuilding'
    | 'IfcBuildingStorey'
    | 'IfcSpace'
    | 'IfcColumn'
    | 'IfcBeam'
    | 'IfcSlab'
    | 'IfcCurtainWall'
    | 'IfcRoofEquipment';
  readonly brickClass?: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly summary: string;
  readonly visibilityTier: 'observed-public' | 'hypothesis-public';
  readonly epistemicStatus: 'observed' | 'public-record' | 'hypothesis';
  readonly observedPromotionForbidden: boolean;
  readonly proposalOnly?: true;
  readonly grantsAuthority?: false;
  readonly verdictProhibited?: true;
  readonly confidence?: number;
  readonly falsifiers: readonly string[];
  readonly promptSha256?: string;
  readonly sourcePhotoLicenseVerified: boolean;
  readonly commercialOk: boolean;
  readonly metrics?: Readonly<Record<string, string | number | boolean>>;
}

export interface BuildingPhotoResilienceNotes {
  readonly floodBcp: string;
  readonly recallInspection: string;
  readonly zebRetrofit: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotionForbidden: true;
  readonly promptSha256: string;
}

export interface BuildingEquipmentAsset {
  readonly assetId: string;
  readonly buildingId: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly category:
    | 'elevator'
    | 'hvac-chiller'
    | 'dhc-heat'
    | 'cubicle-power'
    | 'backup-generator'
    | 'fire-suppression'
    | 'water-pump'
    | 'telecom-mdf';
  readonly brickClass: string;
  readonly unspscCode: string;
  readonly manufacturerNameJa: string;
  readonly manufacturerCorporateNumber?: string;
  readonly floorLocation: string;
  readonly usefulLifeYears: number;
  readonly backupFuelHours?: number;
  readonly activeRecallNoticeId?: string;
  readonly statutoryInspectionKind: StatutoryInspectionKind;
  readonly nextInspectionDueIso?: string;
  readonly inspectionOverdue: boolean;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface AecSupplyChainEntry {
  readonly entryId: string;
  readonly role: 'developer' | 'architect-design' | 'general-contractor' | 'inspection-body' | 'renovation-milestone';
  readonly organizationNameJa: string;
  readonly organizationNameEn: string;
  readonly corporateNumber13?: string;
  readonly milestoneYear: number;
  readonly scopeSummary: string;
  readonly epistemicStatus: 'observed' | 'public-record';
}

export interface BuildingOwnershipValuation {
  readonly buildingId: string;
  readonly ownerKind: OwnerEntityKind;
  readonly corporateNumber13?: string;
  readonly ownerDisplayLabel: string;
  readonly coOwners?: readonly {
    readonly corporateNumber13: string;
    readonly nameJa: string;
    readonly roleLabel: string;
  }[];
  readonly containsNaturalPersonPii: boolean;
  readonly landPriceYenPerSqm?: number;
  readonly landPriceRefYear: number;
  readonly landPriceBenchmarkLocation: string;
  readonly rosenkaYenPerSqm?: number;
  readonly pmlPercent?: number;
  readonly noiYieldPercent?: number;
  readonly valuationBasisStatus: 'observed' | 'hypothesis';
  readonly titleRight:
    | 'ownership'
    | 'co-ownership'
    | 'condominium'
    | 'ordinary-leasehold'
    | 'fixed-term-leasehold'
    | 'trust-beneficiary';
}

export interface PropertyManagementParty {
  readonly partyId: string;
  readonly role: 'AM' | 'PM' | 'BM' | 'MEP-specialist' | 'elevator-maintenance';
  readonly organizationNameJa: string;
  readonly corporateNumber13?: string;
  readonly scopeSummary: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface StatutoryInspectionRecord {
  readonly inspectionId: string;
  readonly kind: StatutoryInspectionKind;
  readonly lawId: string;
  readonly articleRef: string;
  readonly labelJa: string;
  readonly frequencyLabel: string;
  readonly statusLabel: 'scheduled' | 'due-soon' | 'overdue-simulated-check';
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface BuildingTenantAnchor {
  readonly tenantId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly corporateNumber13?: string;
  readonly jsicCode: string;
  readonly jsicSectorJa: string;
  readonly floorTier: string;
  readonly linkedFlowMeshRids: readonly string[];
  readonly linkedUndergroundPassageRids: readonly string[];
  readonly epistemicStatus: 'observed' | 'public-record';
}

export interface BuildingContractRecord {
  readonly contractId: string;
  readonly buildingId: string;
  readonly labelJa: string;
  readonly form: ContractFormKind;
  readonly visibilityTier: DataVisibilityTier;
  readonly publicSummaryOnly: boolean;
  readonly privatePackCid?: string;
  readonly dekKeyRef?: string;
  readonly forceMajeureRentRelief?: boolean;
  readonly maintenanceSlaHours?: number;
  readonly termBandSummary: string;
  readonly falsifiers?: readonly string[];
  readonly containsRawContractText: boolean;
}

export interface BuildingInsuranceRecord {
  readonly policyId: string;
  readonly buildingId: string;
  readonly labelJa: string;
  readonly kind: InsurancePolicyKind;
  readonly visibilityTier: DataVisibilityTier;
  readonly insurerNameJa: string;
  readonly insurerCorporateNumber13?: string;
  readonly sumInsuredYen?: number;
  readonly deductibleYen?: number;
  readonly excludesUninspectedEquipment: boolean;
  readonly pmlPercent?: number;
  readonly coversFlood: boolean;
  readonly coversBusinessInterruption: boolean;
  readonly hazardNoteJa: string;
}

export interface BuildingEsgCertification {
  readonly certId: string;
  readonly scheme: 'CASBEE' | 'DBJ-Green-Building' | 'ZEB' | 'GHG-Scope123';
  readonly ratingOrStage: string;
  readonly referenceYear: number;
  readonly notes: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface BuildingLifecycleGraphNode {
  readonly rid: string;
  readonly domain: BuildingLifecycleDomainId;
  readonly kotobaType: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly summary: string;
  readonly visibilityTier: DataVisibilityTier;
  readonly epistemicStatus: 'observed' | 'public-record' | 'hypothesis';
  readonly observedPromotionForbidden?: true;
  readonly proposalOnly?: true;
  readonly grantsAuthority?: false;
  readonly dataEqualsAuthority?: false;
  readonly verdictProhibited?: true;
  readonly piiExcluded: true;
  readonly corporateNumber?: string;
  readonly unspscCode?: string;
  readonly lawId?: string;
  readonly lawNumber?: string;
  readonly articleRef?: string;
  readonly wikiPath?: string;
  readonly promptSha256?: string;
  readonly falsifiers?: readonly string[];
  readonly sourceRef: string;
}

export interface BuildingLifecycleGraphEdge {
  readonly id: string;
  readonly fromRid: string;
  readonly toRid: string;
  readonly linkType: string;
  readonly relationKind: string;
  readonly labelJa: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
  readonly sourceRef: string;
}

export interface BuildingLifecycleGraphPayload {
  readonly schema: typeof BUILDING_LIFECYCLE_GRAPH_SCHEMA;
  readonly buildingId: PilotBuildingId;
  readonly nodes: readonly BuildingLifecycleGraphNode[];
  readonly edges: readonly BuildingLifecycleGraphEdge[];
}

export interface BuildingLifecycleTraversalResult {
  readonly root: BuildingLifecycleGraphNode;
  readonly maxHops: number;
  readonly visitedNodes: readonly { readonly hop: number; readonly node: BuildingLifecycleGraphNode }[];
  readonly traversedEdges: readonly { readonly hop: number; readonly direction: 'outbound' | 'inbound'; readonly edge: BuildingLifecycleGraphEdge }[];
  readonly domainsReached: readonly BuildingLifecycleDomainId[];
  readonly observedCount: number;
  readonly hypothesisCount: number;
  readonly privateE2eeSlotCount: number;
  readonly governingStatutes: readonly BuildingLifecycleGraphNode[];
  readonly wikiUrl: string | null;
}

export interface BuildingsIndexSummaryEntry {
  readonly buildingId: PilotBuildingId;
  readonly buildingRid: string;
  readonly phase4BuildingRid: string;
  readonly plateauGmlId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly addressJa: string;
  readonly lat: number;
  readonly lon: number;
  readonly footprint: readonly (readonly [number, number])[];
  readonly heightMeters: number;
  readonly floorsAboveGround: number;
  readonly floorsBelowGround: number;
  readonly grossFloorAreaSqm: number;
  readonly completionYear: number;
  readonly zoningCode: string;
  readonly landPriceYenPerSqm: number;
  readonly rosenkaYenPerSqm: number;
  readonly pmlPercent: number;
  readonly packCid: string;
  readonly packUrl: string;
  readonly packCompressedBytes: number;
}

export interface BuildingsIndexPayload {
  readonly schema: typeof BUILDING_BIM_INDEX_SCHEMA;
  readonly region: 'tokyo-station-marunouchi';
  readonly observedAt: string;
  readonly scaleGate: 'L-2-summary-only';
  readonly embedsFullBim: false;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly buildings: readonly BuildingsIndexSummaryEntry[];
}

export interface SingleBuildingBimPackPayload {
  readonly schema: typeof BUILDING_BIM_PACK_SCHEMA;
  readonly buildingId: PilotBuildingId;
  readonly buildingRid: string;
  readonly phase4BuildingRid: string;
  readonly plateauGmlId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly addressJa: string;
  readonly lat: number;
  readonly lon: number;
  readonly footprint: readonly (readonly [number, number])[];
  readonly heightMeters: number;
  readonly plateauHeightMeters: number;
  readonly floorsAboveGround: number;
  readonly floorsBelowGround: number;
  readonly grossFloorAreaSqm: number;
  readonly completionYear: number;
  readonly structureTypeJa: string;
  readonly usageClass: string;
  readonly zoningCode: string;
  readonly dhcConnected: boolean;
  readonly frontageRoadRid: string;
  readonly observedAt: string;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly publicSummaryOnly: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly photoSources: readonly BuildingPhotoSourceRef[];
  readonly bimStoreys: readonly BuildingStoreySlice[];
  readonly bimElements: readonly PhotoReconstructedBimElement[];
  readonly photoHypothesisResilienceNotes: BuildingPhotoResilienceNotes;
  readonly equipmentAssets: readonly BuildingEquipmentAsset[];
  readonly aecSupplyChain: readonly AecSupplyChainEntry[];
  readonly ownershipValuation: BuildingOwnershipValuation;
  readonly propertyManagement: readonly PropertyManagementParty[];
  readonly statutoryInspections: readonly StatutoryInspectionRecord[];
  readonly tenantAnchors: readonly BuildingTenantAnchor[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly insurancePolicies: readonly BuildingInsuranceRecord[];
  readonly esgCertifications: readonly BuildingEsgCertification[];
  readonly statutes: readonly BuildingStatuteCatalogEntry[];
  readonly lifecycleGraph: BuildingLifecycleGraphPayload;
}

export interface BuildingBimManifestBlockEntry {
  readonly id: string;
  readonly buildingId?: PilotBuildingId;
  readonly kind: 'buildings-index' | 'building-bim-pack';
  readonly schema: typeof BUILDING_BIM_INDEX_SCHEMA | typeof BUILDING_BIM_PACK_SCHEMA;
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly entityCount: number;
  readonly linkCount: number;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly sourceProvenance: string;
  readonly receiptCid: string;
}

export interface BuildingBimLifecycleManifest {
  readonly schemaVersion: typeof BUILDING_BIM_MANIFEST_SCHEMA;
  readonly version: string;
  readonly region: 'tokyo-station-marunouchi';
  readonly observedAt: string;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly containsNaturalPersonPii: false;
  readonly containsRawContractText: false;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly externalTileHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly indexBlock: BuildingBimManifestBlockEntry;
  readonly buildingPacks: readonly BuildingBimManifestBlockEntry[];
}

export interface SingleBuildingLazyBimPlan {
  readonly activeScaleBand: string;
  readonly selectedBuildingId: string | null;
  readonly shouldFetchBimBlock: boolean;
  readonly shouldFetchLifecycleGraph: boolean;
  readonly estimatedBytesToFetch: number;
  readonly skippedReason: string | null;
}

export interface BuildingCompoundWhatIfInput {
  readonly scenario:
    | 'flood-substation-bi'
    | 'elevator-recall-overdue-inspection'
    | 'zeb-retrofit-valuation';
  readonly buildingId: string;
  readonly floodDepthMeters?: number;
  readonly backupGenHours?: number;
  readonly affectedEquipment: readonly BuildingEquipmentAsset[];
  readonly insurancePolicies: readonly BuildingInsuranceRecord[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly capexYen?: number;
  readonly expectedNoiDeltaPercent?: number;
}

export interface BuildingCompoundWhatIfResult {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly scenario: string;
  readonly buildingId: string;
  readonly riskLevel: 'low' | 'elevated' | 'critical';
  readonly triggeredStatuteLawIds: readonly string[];
  readonly insuranceExclusionWarnings: readonly string[];
  readonly impactedContractIds: readonly string[];
  readonly summaryNotes: readonly string[];
}

export interface BuildingBimWikiAnchor {
  readonly objectType:
    | 'BuildingBim'
    | 'StatutoryInspection'
    | 'BuildingContract'
    | 'BuildingInsurance';
  readonly kotobaType: string;
  readonly primaryKey: string;
  readonly semanticRid: string;
  readonly title: string;
  readonly summary: string;
  readonly status: 'observed' | 'hypothesis' | 'schema-bridge';
  readonly properties: readonly { readonly name: string; readonly value: string }[];
}

export interface BuildingBimWikiAnchorLink {
  readonly fromType: BuildingBimWikiAnchor['objectType'];
  readonly fromPk: string;
  readonly toDomain: string;
  readonly toType: string;
  readonly toPk: string;
  readonly toTitle: string;
  readonly linkType: string;
  readonly relationKind: string;
  readonly crossDomain: boolean;
  readonly evidenceStatus: 'observed' | 'hypothesis' | 'schema-bridge';
}

// ── Pure Fail-Closed Validators & Evaluators ─────────────────────────────────

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const UNSPSC8_RE = /^\d{8}$/;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RE = /(?:\+81|0\d{1,4})[-\s]?\d{2,4}[-\s]?\d{3,4}/;
const PILOT_ID_SET = new Set<string>(PHASE6_PILOT_BUILDING_IDS);
const LIFECYCLE_DOMAIN_SET = new Set<string>(BUILDING_LIFECYCLE_DOMAINS);

const COARSE_ZERO_BYTE_BANDS = new Set([
  'L4',
  'L3.5',
  'L3',
  'L2.5',
  'L2',
  'L1',
  'L0.5',
  'L0',
  'L-0.5',
  'L-1',
  'L-1.5',
]);

const DEFAULT_BIM_BLOCK_BYTES = 262_144;
const LIFECYCLE_GRAPH_BYTES = 65_536;

const CONSTRUCTION_CONTRACT_FORMS = new Set<ContractFormKind>([
  'lump-sum-construction',
  'design-build',
  'cm-contract',
]);

const FM_CONTRACT_FORMS = new Set<ContractFormKind>([
  'fm-full-maintenance',
  'pog-maintenance',
  'pfi-designated-manager',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isValidPilotBuildingId(value: unknown): value is PilotBuildingId {
  return typeof value === 'string' && PILOT_ID_SET.has(value);
}

export function validatePhotoBimElement(el: PhotoReconstructedBimElement): ValidationResult {
  const errors: string[] = [];
  if (!el || typeof el !== 'object') return { ok: false, errors: ['element must be an object'] };
  if (el.elementId.trim().length === 0) errors.push('elementId must be non-empty');
  if (el.buildingId.trim().length === 0) errors.push('buildingId must be non-empty');
  if (el.sourcePhotoLicenseVerified !== true) errors.push('sourcePhotoLicenseVerified must be true');
  if (el.commercialOk !== true) errors.push('commercialOk must be true');
  if (el.confidence !== undefined) {
    if (!Number.isFinite(el.confidence) || el.confidence < 0 || el.confidence > 1) {
      errors.push('confidence must be finite within [0, 1]');
    }
  }
  if (el.promptSha256 !== undefined && !SHA256_HEX_RE.test(el.promptSha256)) {
    errors.push('promptSha256 must be 64 lowercase hex characters');
  }
  if (el.epistemicStatus === 'hypothesis') {
    if (el.visibilityTier === 'observed-public') {
      errors.push("hypothesis element cannot use visibilityTier 'observed-public'");
    }
    if (el.observedPromotionForbidden !== true) {
      errors.push('hypothesis element must set observedPromotionForbidden=true');
    }
    if (!Array.isArray(el.falsifiers) || !el.falsifiers.some((f) => typeof f === 'string' && f.trim().length > 0)) {
      errors.push('hypothesis element must include at least one non-empty falsifier');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateOwnerPiiAndCorporate(owner: BuildingOwnershipValuation): ValidationResult {
  const errors: string[] = [];
  if (!owner || typeof owner !== 'object') return { ok: false, errors: ['owner must be an object'] };
  if (owner.buildingId.trim().length === 0) errors.push('buildingId must be non-empty');
  if (owner.ownerDisplayLabel.trim().length === 0) errors.push('ownerDisplayLabel must be non-empty');
  if (owner.containsNaturalPersonPii === true) errors.push('containsNaturalPersonPii must be false');
  if (EMAIL_RE.test(owner.ownerDisplayLabel) || PHONE_RE.test(owner.ownerDisplayLabel)) {
    errors.push('ownerDisplayLabel must not contain raw email or phone');
  }
  if (owner.ownerKind === 'natural-person-redacted') {
    if (owner.corporateNumber13 !== undefined) {
      errors.push('natural-person-redacted owner must not carry corporateNumber13');
    }
  } else if (owner.corporateNumber13 !== undefined) {
    if (!isValidNtaCorporateNumber(owner.corporateNumber13)) {
      errors.push('corporateNumber13 failed NTA 13-digit check-digit validation');
    }
  }
  if (owner.coOwners) {
    for (const co of owner.coOwners) {
      if (!isValidNtaCorporateNumber(co.corporateNumber13)) {
        errors.push(`coOwner ${co.nameJa} failed NTA 13-digit check-digit validation`);
      }
    }
  }
  if (owner.pmlPercent !== undefined) {
    if (!Number.isFinite(owner.pmlPercent) || owner.pmlPercent < 0 || owner.pmlPercent > 100) {
      errors.push('pmlPercent must be finite within [0, 100]');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateContractVisibilityBoundary(rec: BuildingContractRecord): ValidationResult {
  const errors: string[] = [];
  if (!rec || typeof rec !== 'object') return { ok: false, errors: ['contract must be an object'] };
  if (rec.contractId.trim().length === 0) errors.push('contractId must be non-empty');
  if (rec.buildingId.trim().length === 0) errors.push('buildingId must be non-empty');
  if (rec.visibilityTier !== 'private-e2ee') {
    if (rec.containsRawContractText === true) {
      errors.push('raw contract text is forbidden outside private-e2ee tier');
    }
    if (rec.publicSummaryOnly !== true) {
      errors.push('public tiers must set publicSummaryOnly=true');
    }
    if (rec.visibilityTier === 'hypothesis-public') {
      if (!Array.isArray(rec.falsifiers) || !rec.falsifiers.some((f) => f.trim().length > 0)) {
        errors.push('hypothesis-public contract requires non-empty falsifiers');
      }
    }
  } else {
    if (!rec.dekKeyRef || rec.dekKeyRef.trim().length === 0 || !rec.dekKeyRef.startsWith('kagitaba://')) {
      errors.push('private-e2ee contract requires non-empty kagitaba:// dekKeyRef');
    }
    if (!rec.privatePackCid || rec.privatePackCid.trim().length === 0) {
      errors.push('private-e2ee contract requires non-empty privatePackCid');
    }
    if (rec.containsRawContractText === true) {
      errors.push('private-e2ee public summary slot must set containsRawContractText=false');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateEquipmentAsset(asset: BuildingEquipmentAsset): ValidationResult {
  const errors: string[] = [];
  if (!asset || typeof asset !== 'object') return { ok: false, errors: ['equipment must be an object'] };
  if (!UNSPSC8_RE.test(asset.unspscCode)) errors.push(`invalid UNSPSC v26 code: ${asset.unspscCode}`);
  if (asset.manufacturerCorporateNumber !== undefined && !isValidNtaCorporateNumber(asset.manufacturerCorporateNumber)) {
    errors.push(`invalid manufacturer corporateNumber: ${asset.manufacturerCorporateNumber}`);
  }
  if (!Number.isFinite(asset.usefulLifeYears) || asset.usefulLifeYears <= 0) {
    errors.push('usefulLifeYears must be positive');
  }
  return { ok: errors.length === 0, errors };
}

export function validateInsurancePolicy(policy: BuildingInsuranceRecord): ValidationResult {
  const errors: string[] = [];
  if (!policy || typeof policy !== 'object') return { ok: false, errors: ['policy must be an object'] };
  if (policy.insurerCorporateNumber13 !== undefined && !isValidNtaCorporateNumber(policy.insurerCorporateNumber13)) {
    errors.push(`invalid insurer corporateNumber13: ${policy.insurerCorporateNumber13}`);
  }
  if (policy.pmlPercent !== undefined && (!Number.isFinite(policy.pmlPercent) || policy.pmlPercent < 0 || policy.pmlPercent > 100)) {
    errors.push('pmlPercent must be finite within [0, 100]');
  }
  return { ok: errors.length === 0, errors };
}

export function planSingleBuildingLazyBimLoad(
  scaleBand: string,
  selectedBuildingId: string | null,
  bimBlockBytes: number = DEFAULT_BIM_BLOCK_BYTES,
): SingleBuildingLazyBimPlan {
  const selectedId =
    selectedBuildingId && selectedBuildingId.trim().length > 0
      ? selectedBuildingId.trim()
      : null;
  const safeBlockBytes =
    Number.isFinite(bimBlockBytes) && bimBlockBytes > 0 ? Math.floor(bimBlockBytes) : 0;

  if (COARSE_ZERO_BYTE_BANDS.has(scaleBand)) {
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: false,
      shouldFetchLifecycleGraph: false,
      estimatedBytesToFetch: 0,
      skippedReason: 'scale band outside street/building LOD (0-byte gate)',
    };
  }
  if (scaleBand === 'L-2') {
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: false,
      shouldFetchLifecycleGraph: false,
      estimatedBytesToFetch: 0,
      skippedReason: 'L-2 district prism and land-price summary only',
    };
  }
  if (scaleBand === 'L-2.5' || scaleBand === 'L-3') {
    if (!selectedId) {
      return {
        activeScaleBand: scaleBand,
        selectedBuildingId: null,
        shouldFetchBimBlock: false,
        shouldFetchLifecycleGraph: false,
        estimatedBytesToFetch: 0,
        skippedReason: 'no building selected',
      };
    }
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: true,
      shouldFetchLifecycleGraph: false,
      estimatedBytesToFetch: safeBlockBytes,
      skippedReason: null,
    };
  }
  if (scaleBand === 'L-4') {
    if (!selectedId) {
      return {
        activeScaleBand: scaleBand,
        selectedBuildingId: null,
        shouldFetchBimBlock: false,
        shouldFetchLifecycleGraph: false,
        estimatedBytesToFetch: 0,
        skippedReason: 'no building selected',
      };
    }
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: true,
      shouldFetchLifecycleGraph: true,
      estimatedBytesToFetch: safeBlockBytes + LIFECYCLE_GRAPH_BYTES,
      skippedReason: null,
    };
  }
  return {
    activeScaleBand: scaleBand,
    selectedBuildingId: selectedId,
    shouldFetchBimBlock: false,
    shouldFetchLifecycleGraph: false,
    estimatedBytesToFetch: 0,
    skippedReason: 'unrecognized scale band (fail-closed)',
  };
}

export function evaluateBuildingCompoundWhatIf(
  input: BuildingCompoundWhatIfInput,
): BuildingCompoundWhatIfResult {
  const lawIds = new Set<string>();
  const warnings: string[] = [];
  const impacted = new Set<string>();
  const notes: string[] = [];
  let riskLevel: 'low' | 'elevated' | 'critical' = 'low';

  if (input.scenario === 'flood-substation-bi') {
    const floodDepth = input.floodDepthMeters ?? 0;
    const hasFloodRisk = floodDepth >= 0.5;
    const hasCubicle = input.affectedEquipment.some((e) => e.category === 'cubicle-power');
    const hasFireSystem = input.affectedEquipment.some((e) => e.category === 'fire-suppression');
    const shortBackup = input.backupGenHours !== undefined && input.backupGenHours < 24;
    const overdueAssets = input.affectedEquipment.filter((e) => e.inspectionOverdue);

    if (hasFloodRisk) {
      lawIds.add(JP_BUILDING_LAW_IDS.buildingStandardsAct);
      notes.push(`flood depth ${floodDepth}m meets >= 0.5m hazard threshold`);
      if (hasCubicle || shortBackup) {
        lawIds.add(JP_BUILDING_LAW_IDS.electricityBusinessAct);
        notes.push('substation cubicle or <24h backup generator exposure detected');
      }
      if (hasFireSystem) {
        lawIds.add(JP_BUILDING_LAW_IDS.fireServiceAct);
        notes.push('fire suppression equipment potentially affected by flooding');
      }
      if (!input.insurancePolicies.some((p) => p.coversFlood)) {
        warnings.push('no insurance policy covers flood damage');
      }
      if (
        !input.insurancePolicies.some(
          (p) => p.coversBusinessInterruption || p.kind === 'business-interruption',
        )
      ) {
        warnings.push('no insurance policy covers business interruption (BI)');
      }
      for (const c of input.contracts) {
        if (c.forceMajeureRentRelief === true) impacted.add(c.contractId);
        if ((hasCubicle || shortBackup) && c.maintenanceSlaHours !== undefined) {
          impacted.add(c.contractId);
        }
      }
    }
    if (overdueAssets.length > 0) {
      for (const p of input.insurancePolicies) {
        if (p.excludesUninspectedEquipment) {
          warnings.push(`policy ${p.policyId} excludes uninspected overdue equipment`);
        }
      }
    }
    if (floodDepth >= 1.0 || (hasFloodRisk && hasCubicle && (warnings.length > 0 || shortBackup))) {
      riskLevel = 'critical';
    } else if (hasFloodRisk || shortBackup || warnings.length > 0) {
      riskLevel = 'elevated';
    }
  } else if (input.scenario === 'elevator-recall-overdue-inspection') {
    const recalled = input.affectedEquipment.filter(
      (e) => e.activeRecallNoticeId !== undefined && e.activeRecallNoticeId.trim().length > 0,
    );
    const overdue = input.affectedEquipment.filter((e) => e.inspectionOverdue);
    const flagged = [...recalled, ...overdue];

    if (flagged.length > 0) {
      lawIds.add(JP_BUILDING_LAW_IDS.buildingStandardsAct);
      notes.push(`recalled=${recalled.length}, overdue=${overdue.length} equipment assets`);
      if (flagged.some((e) => e.category === 'fire-suppression')) {
        lawIds.add(JP_BUILDING_LAW_IDS.fireServiceAct);
      }
      if (flagged.some((e) => e.category === 'cubicle-power' || e.category === 'backup-generator')) {
        lawIds.add(JP_BUILDING_LAW_IDS.electricityBusinessAct);
      }
      if (overdue.length > 0) {
        const overdueIds = overdue.map((e) => e.assetId).join(', ');
        for (const p of input.insurancePolicies) {
          if (p.excludesUninspectedEquipment) {
            warnings.push(`policy ${p.policyId} excludes uninspected equipment (overdue: ${overdueIds})`);
          }
        }
      }
      for (const c of input.contracts) {
        if (FM_CONTRACT_FORMS.has(c.form) || c.maintenanceSlaHours !== undefined) {
          impacted.add(c.contractId);
        }
      }
    }
    if ((recalled.length > 0 && overdue.length > 0) || (overdue.length > 0 && warnings.length > 0)) {
      riskLevel = 'critical';
    } else if (recalled.length > 0 || overdue.length > 0) {
      riskLevel = 'elevated';
    }
  } else {
    const capex = input.capexYen ?? 0;
    const noiDelta = input.expectedNoiDeltaPercent ?? 0;
    const hasConstructionContract = input.contracts.some((c) => CONSTRUCTION_CONTRACT_FORMS.has(c.form));
    lawIds.add(JP_BUILDING_LAW_IDS.airPollutionControlAct);
    lawIds.add(JP_BUILDING_LAW_IDS.buildingStandardsAct);
    notes.push('asbestos pre-renovation survey required under Air Pollution Control Act');
    if (capex >= 5_000_000 || hasConstructionContract) {
      lawIds.add(JP_BUILDING_LAW_IDS.constructionBusinessAct);
      notes.push('Construction Business Act compliance triggered by CAPEX or construction contract');
    }
    if (capex > 0 && !input.insurancePolicies.some((p) => p.kind === 'car-ear-construction')) {
      warnings.push('ZEB retrofit CAPEX lacks car-ear-construction policy coverage');
    }
    for (const c of input.contracts) {
      if (
        CONSTRUCTION_CONTRACT_FORMS.has(c.form)
        || c.form === 'ppa-energy'
        || c.form === 'fm-full-maintenance'
      ) {
        impacted.add(c.contractId);
      }
    }
    if (capex > 0 && noiDelta < 0 && warnings.length > 0) {
      riskLevel = 'critical';
    } else if (capex > 0 || noiDelta < 0) {
      riskLevel = 'elevated';
    }
    notes.push(`capexYen=${capex}, expectedNoiDeltaPercent=${noiDelta}`);
  }

  return {
    proposalOnly: true,
    grantsAuthority: false,
    scenario: input.scenario,
    buildingId: input.buildingId,
    riskLevel,
    triggeredStatuteLawIds: [...lawIds],
    insuranceExclusionWarnings: warnings,
    impactedContractIds: [...impacted],
    summaryNotes: notes,
  };
}

export function traverseBuildingLifecycleGraph(
  graph: BuildingLifecycleGraphPayload,
  rootRid: string,
  maxHops = 8,
): BuildingLifecycleTraversalResult | null {
  const hops = Math.min(8, Math.max(1, Math.trunc(maxHops)));
  const nodeByRid = new Map<string, BuildingLifecycleGraphNode>();
  for (const node of graph.nodes) {
    nodeByRid.set(node.rid, node);
  }
  const root = nodeByRid.get(rootRid);
  if (!root) return null;

  type AdjEntry = {
    readonly neighborRid: string;
    readonly direction: 'outbound' | 'inbound';
    readonly edge: BuildingLifecycleGraphEdge;
  };
  const adj = new Map<string, AdjEntry[]>();
  for (const edge of graph.edges) {
    if (!nodeByRid.has(edge.fromRid) || !nodeByRid.has(edge.toRid)) continue;
    let outList = adj.get(edge.fromRid);
    if (!outList) { outList = []; adj.set(edge.fromRid, outList); }
    outList.push({ neighborRid: edge.toRid, direction: 'outbound', edge });

    let inList = adj.get(edge.toRid);
    if (!inList) { inList = []; adj.set(edge.toRid, inList); }
    inList.push({ neighborRid: edge.fromRid, direction: 'inbound', edge });
  }
  for (const list of adj.values()) {
    list.sort((a, b) => a.edge.id.localeCompare(b.edge.id));
  }

  const visitedHop = new Map<string, number>([[rootRid, 0]]);
  const queue: string[] = [rootRid];
  const visitedNodes: { hop: number; node: BuildingLifecycleGraphNode }[] = [{ hop: 0, node: root }];
  const seenEdges = new Set<string>();
  const traversedEdges: { hop: number; direction: 'outbound' | 'inbound'; edge: BuildingLifecycleGraphEdge }[] = [];

  for (let q = 0; q < queue.length; q += 1) {
    const currentRid = queue[q]!;
    const currentHop = visitedHop.get(currentRid)!;
    if (currentHop >= hops) continue;
    const neighbors = adj.get(currentRid) ?? [];
    for (const item of neighbors) {
      const nextHop = currentHop + 1;
      const edgeKey = `${item.edge.id}|${item.edge.fromRid}|${item.edge.toRid}`;
      if (!seenEdges.has(edgeKey)) {
        seenEdges.add(edgeKey);
        traversedEdges.push({ hop: nextHop, direction: item.direction, edge: item.edge });
      }
      if (!visitedHop.has(item.neighborRid)) {
        visitedHop.set(item.neighborRid, nextHop);
        visitedNodes.push({ hop: nextHop, node: nodeByRid.get(item.neighborRid)! });
        queue.push(item.neighborRid);
      }
    }
  }

  const domainSet = new Set<BuildingLifecycleDomainId>();
  let observedCount = 0;
  let hypothesisCount = 0;
  let privateE2eeSlotCount = 0;
  const governingStatutes: BuildingLifecycleGraphNode[] = [];
  for (const entry of visitedNodes) {
    domainSet.add(entry.node.domain);
    if (entry.node.epistemicStatus === 'hypothesis') hypothesisCount += 1;
    else observedCount += 1;
    if (entry.node.visibilityTier === 'private-e2ee') privateE2eeSlotCount += 1;
    if (entry.node.kotobaType === ':legal/StatuteArticle') {
      governingStatutes.push(entry.node);
    }
  }
  governingStatutes.sort((a, b) => a.rid.localeCompare(b.rid));
  const domainsReached = BUILDING_LIFECYCLE_DOMAINS.filter((d) => domainSet.has(d));

  return {
    root,
    maxHops: hops,
    visitedNodes,
    traversedEdges,
    domainsReached,
    observedCount,
    hypothesisCount,
    privateE2eeSlotCount,
    governingStatutes,
    wikiUrl: root.wikiPath ?? null,
  };
}

export function validateBuildingBimPack(pack: SingleBuildingBimPackPayload): void {
  if (!pack || typeof pack !== 'object') throw new Error('bim-pack-invalid: expected object');
  if (pack.schema !== BUILDING_BIM_PACK_SCHEMA) throw new Error('bim-pack-invalid: unexpected schema');
  if (!isValidPilotBuildingId(pack.buildingId)) throw new Error('bim-pack-invalid: unknown buildingId ' + String(pack.buildingId));
  if (
    pack.payloadRetentionMode !== 'commercial-ok-body'
    || pack.commercialOk !== true
    || pack.licenseVerified !== true
    || pack.piiExcluded !== true
    || pack.containsNaturalPersonPii !== false
    || pack.containsRawContractText !== false
    || pack.publicSummaryOnly !== true
    || pack.r2Used !== false
    || pack.b2BackedOnly !== true
  ) {
    throw new Error('bim-pack-invalid: storage/license/privacy invariants violated for ' + pack.buildingId);
  }
  for (const photo of pack.photoSources) {
    if (photo.sourcePhotoLicenseVerified !== true || photo.commercialOk !== true || photo.piiRedacted !== true) {
      throw new Error('bim-pack-invalid: photo license/PII check failed for ' + photo.photoRefId);
    }
  }
  for (const el of pack.bimElements) {
    const res = validatePhotoBimElement(el);
    if (!res.ok) throw new Error(`bim-element-invalid (${el.elementId}): ${res.errors.join('; ')}`);
  }
  for (const eq of pack.equipmentAssets) {
    const res = validateEquipmentAsset(eq);
    if (!res.ok) throw new Error(`bim-equipment-invalid (${eq.assetId}): ${res.errors.join('; ')}`);
  }
  for (const aec of pack.aecSupplyChain) {
    if (aec.corporateNumber13 !== undefined && !isValidNtaCorporateNumber(aec.corporateNumber13)) {
      throw new Error(`bim-aec-invalid-jcn (${aec.entryId}): ${aec.corporateNumber13}`);
    }
  }
  const ownerRes = validateOwnerPiiAndCorporate(pack.ownershipValuation);
  if (!ownerRes.ok) throw new Error(`bim-owner-invalid (${pack.buildingId}): ${ownerRes.errors.join('; ')}`);
  for (const pm of pack.propertyManagement) {
    if (pm.corporateNumber13 !== undefined && !isValidNtaCorporateNumber(pm.corporateNumber13)) {
      throw new Error(`bim-pm-invalid-jcn (${pm.partyId}): ${pm.corporateNumber13}`);
    }
  }
  for (const tenant of pack.tenantAnchors) {
    if (tenant.corporateNumber13 !== undefined && !isValidNtaCorporateNumber(tenant.corporateNumber13)) {
      throw new Error(`bim-tenant-invalid-jcn (${tenant.tenantId}): ${tenant.corporateNumber13}`);
    }
  }
  for (const c of pack.contracts) {
    const res = validateContractVisibilityBoundary(c);
    if (!res.ok) throw new Error(`bim-contract-invalid (${c.contractId}): ${res.errors.join('; ')}`);
  }
  for (const pol of pack.insurancePolicies) {
    const res = validateInsurancePolicy(pol);
    if (!res.ok) throw new Error(`bim-insurance-invalid (${pol.policyId}): ${res.errors.join('; ')}`);
  }
  const lawSet = new Set(pack.statutes.map((s) => s.lawId));
  for (const req of JP_BUILDING_LIFECYCLE_STATUTES) {
    if (!lawSet.has(req.lawId)) {
      throw new Error(`bim-statute-missing (${pack.buildingId}): ${req.lawName} (${req.lawId})`);
    }
  }
  const nodeIds = new Set<string>();
  for (const n of pack.lifecycleGraph.nodes) {
    if (!LIFECYCLE_DOMAIN_SET.has(n.domain)) throw new Error(`bim-graph-node-invalid-domain: ${n.rid}`);
    if (n.piiExcluded !== true) throw new Error(`bim-graph-node-pii: ${n.rid}`);
    if (n.corporateNumber !== undefined && !isValidNtaCorporateNumber(n.corporateNumber)) {
      throw new Error(`bim-graph-node-invalid-jcn: ${n.rid}`);
    }
    if (n.epistemicStatus === 'hypothesis' && n.observedPromotionForbidden !== true) {
      throw new Error(`bim-graph-hypothesis-guard: ${n.rid}`);
    }
    nodeIds.add(n.rid);
  }
  for (const e of pack.lifecycleGraph.edges) {
    if (!nodeIds.has(e.fromRid) || !nodeIds.has(e.toRid)) {
      throw new Error(`bim-graph-dangling-edge: ${e.id} (${e.fromRid} -> ${e.toRid})`);
    }
  }
}

function validateBlockPinEntry(entry: unknown, label: string, maxGzBytes: number): void {
  if (!isRecord(entry)) throw new Error('bim-manifest-invalid: block entry must be object for ' + label);
  const cid = entry.cid;
  if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) {
    throw new Error('bim-manifest-invalid: invalid raw CIDv1 for ' + label);
  }
  const url = entry.url;
  if (typeof url !== 'string' || url !== '/ipfs/' + cid) {
    throw new Error('bim-manifest-invalid: url must equal /ipfs/<cid> for ' + label);
  }
  if (entry.encoding !== 'gzip' || entry.mediaType !== 'application/json') {
    throw new Error('bim-manifest-invalid: expected gzipped json for ' + label);
  }
  if (!isPositiveSafeInt(entry.compressedBytes) || entry.compressedBytes >= maxGzBytes) {
    throw new Error(`bim-manifest-invalid: compressedBytes must be in (0, ${maxGzBytes}) for ${label}`);
  }
  if (!isPositiveSafeInt(entry.rawBytes)) {
    throw new Error('bim-manifest-invalid: invalid rawBytes for ' + label);
  }
  if (typeof entry.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(entry.compressedSha256)) {
    throw new Error('bim-manifest-invalid: invalid compressedSha256 for ' + label);
  }
  if (typeof entry.rawSha256 !== 'string' || !SHA256_HEX_RE.test(entry.rawSha256)) {
    throw new Error('bim-manifest-invalid: invalid rawSha256 for ' + label);
  }
  if (
    entry.payloadRetentionMode !== 'commercial-ok-body'
    || entry.commercialOk !== true
    || entry.licenseVerified !== true
    || entry.piiExcluded !== true
    || entry.r2Used !== false
    || entry.b2BackedOnly !== true
  ) {
    throw new Error('bim-manifest-invalid: storage/license/privacy flags violated for ' + label);
  }
}

export function validateBuildingBimManifest(manifest: unknown): BuildingBimLifecycleManifest {
  if (!isRecord(manifest)) throw new Error('bim-manifest-invalid: expected object');
  if (manifest.schemaVersion !== BUILDING_BIM_MANIFEST_SCHEMA) {
    throw new Error('bim-manifest-invalid: unexpected schemaVersion');
  }
  if (manifest.storagePlane !== 'yataverse-ipfs-b2') {
    throw new Error('bim-manifest-invalid: storagePlane must be yataverse-ipfs-b2');
  }
  if (
    manifest.payloadRetentionMode !== 'commercial-ok-body'
    || manifest.commercialOk !== true
    || manifest.licenseVerified !== true
    || manifest.piiExcluded !== true
    || manifest.containsNaturalPersonPii !== false
    || manifest.containsRawContractText !== false
    || manifest.r2Used !== false
    || manifest.b2BackedOnly !== true
  ) {
    throw new Error('bim-manifest-invalid: top-level storage/license/privacy invariants violated');
  }
  if (!Array.isArray(manifest.externalTileHostsAllowed) || manifest.externalTileHostsAllowed.length !== 0) {
    throw new Error('bim-manifest-invalid: externalTileHostsAllowed must be empty');
  }
  if (manifest.runtimeExternalRequestsAllowed !== false) {
    throw new Error('bim-manifest-invalid: runtimeExternalRequestsAllowed must be false');
  }
  validateBlockPinEntry(manifest.indexBlock, 'tokyo-bim-buildings-index', MAX_BUILDINGS_INDEX_GZIP_BYTES);
  if (!Array.isArray(manifest.buildingPacks) || manifest.buildingPacks.length !== 3) {
    throw new Error('bim-manifest-invalid: buildingPacks must contain exactly 3 pilot buildings');
  }
  const seen = new Set<string>();
  for (const pack of manifest.buildingPacks) {
    if (!isRecord(pack) || !isValidPilotBuildingId(pack.buildingId) || seen.has(pack.buildingId)) {
      throw new Error('bim-manifest-invalid: invalid or duplicate buildingId in buildingPacks');
    }
    seen.add(pack.buildingId);
    validateBlockPinEntry(pack, String(pack.id ?? pack.buildingId), MAX_BUILDING_BIM_PACK_GZIP_BYTES);
  }
  return manifest as unknown as BuildingBimLifecycleManifest;
}

export function verifyBuildingBimBlockTwoPin(
  compressedBytes: Uint8Array,
  rawBytes: Uint8Array,
  expected: {
    readonly compressedBytes: number;
    readonly compressedSha256: string;
    readonly rawBytes: number;
    readonly rawSha256: string;
  },
  actualCompressedSha256Hex: string,
  actualRawSha256Hex: string,
): { readonly ok: true } {
  if (compressedBytes.byteLength !== expected.compressedBytes) {
    throw new Error(`bim-compressed-length-mismatch: expected ${expected.compressedBytes}, got ${compressedBytes.byteLength}`);
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(`bim-compressed-sha256-mismatch: expected ${expected.compressedSha256}, got ${actualCompressedSha256Hex}`);
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(`bim-raw-length-mismatch: expected ${expected.rawBytes}, got ${rawBytes.byteLength}`);
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(`bim-raw-sha256-mismatch: expected ${expected.rawSha256}, got ${actualRawSha256Hex}`);
  }
  return { ok: true };
}

// ── 6 Featured Object Wiki Anchors & Cross-Domain Links (AWAI-5108) ───────────

export const BUILDING_BIM_WIKI_FEATURED_ANCHORS: readonly BuildingBimWikiAnchor[] = Object.freeze([
  Object.freeze({
    objectType: 'BuildingBim',
    kotobaType: ':bim/Building',
    primaryKey: 'marunouchi-building-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bim-bldg-marunouchi-building',
    title: '丸の内ビルディング（丸ビル）Public-Photo BIM & 9-Domain Lifecycle',
    summary: '37F/B4F, 179m, ~160,000 sqm (2002, Marunouchi DHC, Mitsubishi Estate JCN 2010001008774, Mitsubishi Jisho Design / Taisei). Separates PLATEAU observed facts from Murakumo-falsifiable parametric BIM slices across 9 domains (MEP/UNSPSC, AEC, valuation, Art. 12 inspection, tenants, 3-tier contracts, insurance/PML, ESG & 19 e-Gov statutes).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'buildingId', value: 'marunouchi-building' },
      { name: 'plateauGmlId', value: 'bldg-13101-marunouchi-bldg' },
      { name: 'storeys', value: '37F / B4F' },
      { name: 'heightMeters', value: '179.0' },
      { name: 'grossFloorAreaSqm', value: '160000' },
      { name: 'completionYear', value: '2002' },
      { name: 'ownerCorporateNumber', value: '2010001008774' },
      { name: 'promptSha256', value: PHASE6_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'BuildingBim',
    kotobaType: ':bim/Building',
    primaryKey: 'jp-tower-kitte-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bim-bldg-jp-tower-kitte',
    title: 'JPタワー（KITTE丸の内）Public-Photo BIM & 9-Domain Lifecycle',
    summary: '38F/B4F, 200m, ~212,000 sqm (2012, preserved former Tokyo Central Post Office podium + seismic damping, Japan Post JCN 5010001112697 / Mitsubishi Estate JCN 2010001008774). Full 9-domain lifecycle graph linked to underground corridors, KITTE retail anchors, statutory inspections, and 19 e-Gov statutes.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'buildingId', value: 'jp-tower-kitte' },
      { name: 'plateauGmlId', value: 'bldg-13101-jp-tower-kitte' },
      { name: 'storeys', value: '38F / B4F' },
      { name: 'heightMeters', value: '200.0' },
      { name: 'grossFloorAreaSqm', value: '212000' },
      { name: 'completionYear', value: '2012' },
      { name: 'ownerCorporateNumber', value: '5010001112697' },
      { name: 'promptSha256', value: PHASE6_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'BuildingBim',
    kotobaType: ':bim/Building',
    primaryKey: 'grantokyo-north-tower-bim',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bim-bldg-grantokyo-north-tower',
    title: 'グラントウキョウ ノースタワー Public-Photo BIM & 9-Domain Lifecycle',
    summary: '43F/B4F, 205m, ~212,000 sqm (2007, Daimaru Tokyo B1F-13F + high-rise office, JR East JCN 9011001029597 / Mitsui Fudosan JCN 6010001034957). Lazy single-building pack uniting Yaesu pedestrian/underground meshes, Daimaru anchor tenant, MEP/UNSPSC, insurance exclusions, and 19 e-Gov statutes.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'buildingId', value: 'grantokyo-north-tower' },
      { name: 'plateauGmlId', value: 'bldg-13101-grantokyo-north' },
      { name: 'storeys', value: '43F / B4F' },
      { name: 'heightMeters', value: '205.0' },
      { name: 'grossFloorAreaSqm', value: '212000' },
      { name: 'completionYear', value: '2007' },
      { name: 'ownerCorporateNumber', value: '9011001029597' },
      { name: 'promptSha256', value: PHASE6_MURAKUMO_BIM_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'StatutoryInspection',
    kotobaType: ':hozen/StatutoryInspection',
    primaryKey: 'statutory-inspection-bsa-art12',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bim-insp-bsa-art12',
    title: '建築基準法 第12条 定期報告制度（特定建築物・建築設備・防火設備・昇降機）',
    summary: 'Periodic statutory inspection anchor under Building Standards Act Art. 12 (e-Gov LawId 325AC0000000201) paired with Fire Service Act Art. 17-3-3 (323AC1000000186), Electricity Business Act (339AC0000000170), Building Sanitation Act (345AC1000000020), Energy Conservation Act (354AC0000000049), and Fluorocarbon Act (413AC1000000064).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'lawId', value: '325AC0000000201' },
      { name: 'articleRef', value: '第12条' },
      { name: 'scopes', value: 'building, equipment, fire-door, elevator' },
      { name: 'linkedFireLawId', value: '323AC1000000186' },
      { name: 'linkedElectricityLawId', value: '339AC0000000170' },
    ]),
  }),
  Object.freeze({
    objectType: 'BuildingContract',
    kotobaType: ':keiyaku/BuildingContract',
    primaryKey: 'three-tier-lease-contract-boundary',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bim-contract-3tier-boundary',
    title: '建物賃貸借・施工・FM契約 3-Tier 可視性境界',
    summary: 'Fail-closed visibility boundary separating observed-public disclosures, hypothesis-public market term bands (with falsifiers), and Tier 3 private-e2ee reference slots (kagitaba:// DEK ref, snapshot-v2-private-packs pointer, containsRawContractText=false, publicSummaryOnly=true).',
    status: 'schema-bridge',
    properties: Object.freeze([
      { name: 'tiers', value: 'observed-public | hypothesis-public | private-e2ee' },
      { name: 'containsRawContractText', value: 'false' },
      { name: 'publicSummaryOnly', value: 'true' },
      { name: 'privateSlotRefScheme', value: 'kagitaba://' },
      { name: 'linkedLawId', value: '403AC0000000090' },
    ]),
  }),
  Object.freeze({
    objectType: 'BuildingInsurance',
    kotobaType: ':hoken/InsurancePolicy',
    primaryKey: 'property-bi-insurance-pml',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bim-ins-property-bi-pml',
    title: '建物火災・水災・地震 PML・営業中断（BI）・施設賠償保険モデル',
    summary: 'Insurance and hazard linkage model covering fire/all-risk, earthquake extension/PML, facility/elevator liability, machinery breakdown, CAR/EAR, BI, and cyber BEMS/OT with excludesUninspectedEquipment checks linked to NTA-verified insurers (2010001008824, 4011101023372, 6010001008795).',
    status: 'observed',
    properties: Object.freeze([
      { name: 'insuranceActLawId', value: '420AC0000000056' },
      { name: 'insuranceBusinessActLawId', value: '407AC0000000105' },
      { name: 'verifiedInsurerJcns', value: '2010001008824, 4011101023372, 6010001008795' },
      { name: 'whatIfExclusionCheck', value: 'excludesUninspectedEquipment' },
    ]),
  }),
]);

export const BUILDING_BIM_WIKI_ANCHOR_LINKS: readonly BuildingBimWikiAnchorLink[] = Object.freeze([
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'tokyo-station-twin', toType: 'Building', toPk: 'tokyo-station-marunouchi', toTitle: '東京駅丸の内駅舎 (Tokyo Station Marunouchi Building)', linkType: 'bim-adjacent-station', relationKind: 'adjacent-landmark', crossDomain: true, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'tokyo-dynamic-mobility', toType: 'PedestrianMeshDensity', toPk: 'marunouchi-yaesu-mesh', toTitle: '丸の内・八重洲 250m 人流メッシュ（k>=15 匿名化集計）', linkType: 'bim-served-by-mesh', relationKind: 'pedestrian-flow-link', crossDomain: true, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'tatemono-bim-fudosan', toType: 'StatutoryInspection', toPk: 'statutory-inspection-bsa-art12', toTitle: '建築基準法 第12条 定期報告制度', linkType: 'bim-subject-to-inspection', relationKind: 'statutory-inspection', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'tatemono-bim-fudosan', toType: 'BuildingContract', toPk: 'three-tier-lease-contract-boundary', toTitle: '建物賃貸借・施工・FM契約 3-Tier 可視性境界', linkType: 'bim-governed-by-contract-tier', relationKind: 'visibility-boundary', crossDomain: false, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'tatemono-bim-fudosan', toType: 'BuildingInsurance', toPk: 'property-bi-insurance-pml', toTitle: '建物火災・水災・地震 PML・営業中断（BI）・施設賠償保険モデル', linkType: 'bim-covered-by-insurance', relationKind: 'risk-transfer', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'jp-tower-kitte-bim', toDomain: 'tokyo-dynamic-mobility', toType: 'UndergroundPassage', toPk: 'yaechika-underground', toTitle: '八重洲地下街（ヤエチカ）・東京駅地下連絡通路網', linkType: 'bim-connected-underground', relationKind: 'subsurface-link', crossDomain: true, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'jp-tower-kitte-bim', toDomain: 'tatemono-bim-fudosan', toType: 'StatutoryInspection', toPk: 'statutory-inspection-bsa-art12', toTitle: '建築基準法 第12条 定期報告制度', linkType: 'bim-subject-to-inspection', relationKind: 'statutory-inspection', crossDomain: false, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'grantokyo-north-tower-bim', toDomain: 'tokyo-dynamic-mobility', toType: 'UndergroundPassage', toPk: 'yaechika-underground', toTitle: '八重洲地下街（ヤエチカ）・東京駅地下連絡通路網', linkType: 'bim-connected-underground', relationKind: 'subsurface-link', crossDomain: true, evidenceStatus: 'observed' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'grantokyo-north-tower-bim', toDomain: 'corporate', toType: 'CorporateEntity', toPk: 'corporateentity-root', toTitle: 'CorporateEntity (hojin-chishiki schema)', linkType: 'bim-stakeholder-corporate', relationKind: 'corporate-entity', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'geospatial', toType: 'GeoFeature', toPk: 'geofeature-root', toTitle: 'GeoFeature (chikyu-kukan schema)', linkType: 'bim-located-in-geospatial', relationKind: 'located-in', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'BuildingBim', fromPk: 'marunouchi-building-bim', toDomain: 'value-chain', toType: 'SupplyChainBenchmark', toPk: 'supplychainbenchmark-root', toTitle: 'SupplyChainBenchmark (value-chain schema)', linkType: 'bim-aec-value-chain', relationKind: 'supply-chain', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'StatutoryInspection', fromPk: 'statutory-inspection-bsa-art12', toDomain: 'legal', toType: 'Statute', toPk: 'statute-root', toTitle: 'Statute (horei-shihou schema)', linkType: 'inspection-statute-in-legal', relationKind: 'governed-by-statute', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'BuildingContract', fromPk: 'three-tier-lease-contract-boundary', toDomain: 'legal', toType: 'Statute', toPk: 'statute-root', toTitle: 'Statute (horei-shihou schema)', linkType: 'contract-statute-in-legal', relationKind: 'governed-by-statute', crossDomain: true, evidenceStatus: 'schema-bridge' }),
  Object.freeze({ fromType: 'BuildingInsurance', fromPk: 'property-bi-insurance-pml', toDomain: 'legal', toType: 'Statute', toPk: 'statute-root', toTitle: 'Statute (horei-shihou schema)', linkType: 'insurance-statute-in-legal', relationKind: 'governed-by-statute', crossDomain: true, evidenceStatus: 'schema-bridge' }),
]);
