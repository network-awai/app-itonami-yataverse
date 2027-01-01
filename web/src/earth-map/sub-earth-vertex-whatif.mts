// AWAI-4801 + AWAI-5045: Deterministic Sub-Earth Tokyo Station Vertex What-if evaluator
// (roadwork-art77, supplier-halt, permit-audit, compound-rain-event-roadwork, weight-recall-audit).
// Pure module: zero node:* imports, zero DOM globals, zero external hosts.
// Data != Authority: proposalOnly: true, grantsAuthority: false, dataEqualsAuthority: false.
import {
  traverseTokyoStationOntology,
  type SubEarthGraphNode,
  type SubEarthSemanticGraphPayload,
} from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  mergeSubEarthSemanticGraphs,
  type DynamicMobilityGraphNode,
  type DynamicUrbanSnapshotPayload,
  type DynamicVehicleRecord,
} from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import {
  JP_BUILDING_LIFECYCLE_STATUTES,
  evaluateBuildingCompoundWhatIf,
  type BuildingCompoundWhatIfResult,
  type BuildingEquipmentAsset,
  type BuildingStoreySlice,
  type SingleBuildingBimPackPayload,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  evaluateGlobalCompoundWhatIf,
  type GlobalBuildingRecord,
  type GlobalBuildingStatuteEntry,
  type GlobalCompoundWhatIfResult,
  type GlobalCorporateIdentifierRef,
  type GlobalRegionOrFallbackId,
} from '../../../ontology/sub-earth/global-building-twin-ontology.mts';
import { GLOBAL_CITY_UI_DESCRIPTORS } from './global-region-loader.mts';
import type { DynamicSnapshotApiResponse } from './dynamic-mobility-loader.mts';
import type { L2PlateauBuilding, L3StreetObject } from './sub-earth-loader.mts';

export type SubEarthVertexScenarioId =
  | 'roadwork-art77'
  | 'supplier-halt'
  | 'permit-audit'
  | 'compound-rain-event-roadwork'
  | 'weight-recall-audit'
  | 'building-flood-substation-bi'
  | 'building-elevator-recall-art12'
  | 'building-zeb-retrofit-valuation'
  | 'hurricane-coastal-surge-bi'
  | 'carbon-mandate-ll97-epbd'
  | 'elevator-recall-statutory-audit';

export interface BuildingVertexDetails {
  readonly buildingId: string;
  readonly buildingNameJa: string;
  readonly regionId?: GlobalRegionOrFallbackId;
  readonly jurisdiction?: string;
  readonly riskLevel: 'low' | 'elevated' | 'critical';
  readonly highlightedStoreyTiers: readonly BuildingStoreySlice['tierKind'][];
  readonly highlightedEquipmentCategories: readonly BuildingEquipmentAsset['category'][];
  readonly highlightedEquipmentAssetIds: readonly string[];
  readonly insuranceExclusionWarnings: readonly string[];
  readonly impactedContractIds: readonly string[];
  readonly triggeredStatuteLawIds: readonly string[];
  readonly coreResult?: BuildingCompoundWhatIfResult;
  readonly globalCoreResult?: GlobalCompoundWhatIfResult;
  readonly floodDepthMeters?: number;
  readonly backupGenHours?: number;
  readonly forceMajeureClauseCount?: number;
  readonly capexYen?: number;
  readonly capexFormatted?: string;
  readonly scope2ReductionPct?: number;
  readonly landPriceYenPerSqm?: number;
  readonly rosenkaYenPerSqm?: number;
  readonly noiUpliftPct?: number;
}

export interface SubEarthVertexMetrics {
  readonly primaryCount: number;
  readonly primaryLabel: string;
  readonly secondaryCount: number;
  readonly secondaryLabel: string;
  readonly statuteCount: number;
  readonly corporateCount: number;
}

export interface CompoundScenarioMetrics {
  readonly precipitationMmH: number;
  readonly windSpeedMs: number;
  readonly eventAttendance: number;
  readonly roadworkLaneReductionPct: number;
  readonly undergroundShiftPct: number;
  readonly projectedTrafficSpeedKmH: number;
  readonly baseTrafficSpeedKmH: number;
  readonly craneWindHaltRecommended: boolean;
  readonly vehicleWeightLimitExceeded: boolean;
  readonly recallAuditCount: number;
  readonly compositeStressScore: number;
  readonly busDelayMinEstimate: number;
}

export interface CompoundScenarioParams {
  readonly precipitationMmH?: number;
  readonly windSpeedMs?: number;
  readonly eventAttendance?: number;
  readonly roadworkLaneReductionPct?: number;
}

export type VertexGraphNode = SubEarthGraphNode | DynamicMobilityGraphNode;

export interface SubEarthVertexWhatIfResult {
  readonly scenarioId: SubEarthVertexScenarioId;
  readonly title: string;
  readonly subtitle: string;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly deterministic: true;
  readonly metrics: SubEarthVertexMetrics;
  readonly impactedRoadRids: readonly string[];
  readonly impactedBuildingRids: readonly string[];
  readonly impactedSiteRids: readonly string[];
  readonly impactedEquipmentRids: readonly string[];
  readonly impactedUndergroundRids?: readonly string[];
  readonly impactedVehicleRids?: readonly string[];
  readonly impactedEventRids?: readonly string[];
  readonly impactedTrafficLinkRids?: readonly string[];
  readonly compoundMetrics?: CompoundScenarioMetrics;
  readonly affectedVehicles?: readonly DynamicVehicleRecord[];
  readonly buildingWhatIf?: BuildingVertexDetails;
  readonly governingStatutes: readonly VertexGraphNode[];
  readonly affectedTenders: readonly VertexGraphNode[];
  readonly affectedCorporates: readonly VertexGraphNode[];
  readonly affectedCommodities: readonly VertexGraphNode[];
  readonly affectedPermits: readonly VertexGraphNode[];
  readonly governedBuildings: readonly {
    readonly rid: string;
    readonly nameJa: string;
    readonly zoningCode: string;
    readonly heightMeters: number;
    readonly hasActiveConstruction: boolean;
  }[];
  readonly explanationRules: readonly string[];
}

export interface EvaluateSubEarthVertexInput {
  readonly scenarioId: SubEarthVertexScenarioId;
  readonly graph: SubEarthSemanticGraphPayload | null;
  readonly buildings?: readonly L2PlateauBuilding[];
  readonly streetObjects?: readonly L3StreetObject[];
  readonly dynamicSnapshot?: DynamicUrbanSnapshotPayload | DynamicSnapshotApiResponse | null;
  readonly compoundParams?: CompoundScenarioParams;
  readonly buildingBimPack?: SingleBuildingBimPackPayload | null;
  readonly globalBuildingRecord?: GlobalBuildingRecord | null;
  readonly activeRegionId?: GlobalRegionOrFallbackId;
  readonly buildingParams?: {
    readonly floodDepthMeters?: number;
    readonly capexYen?: number;
    readonly expectedNoiDeltaPercent?: number;
  };
}

export function isBuildingVertexScenario(id: SubEarthVertexScenarioId | null | undefined): boolean {
  return id === 'building-flood-substation-bi'
    || id === 'building-elevator-recall-art12'
    || id === 'building-zeb-retrofit-valuation'
    || id === 'hurricane-coastal-surge-bi'
    || id === 'carbon-mandate-ll97-epbd'
    || id === 'elevator-recall-statutory-audit';
}

export function isGlobalVertexScenario(id: SubEarthVertexScenarioId | null | undefined): boolean {
  return id === 'hurricane-coastal-surge-bi'
    || id === 'carbon-mandate-ll97-epbd'
    || id === 'elevator-recall-statutory-audit';
}

const RID_PREFIX = 'ri.ontology.yataverse.sub-earth.';
const rid = (slug: string) => RID_PREFIX + slug;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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

function normalizeSubEarthVertexToken(raw: string | null | undefined): SubEarthVertexScenarioId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'roadwork-art77' || tok === 'roadwork' || tok === 'art77') return 'roadwork-art77';
  if (tok === 'supplier-halt' || tok === 'supplier' || tok === 'unspsc') return 'supplier-halt';
  if (tok === 'permit-audit' || tok === 'permit' || tok === 'audit') return 'permit-audit';
  if (tok === 'compound-rain-event-roadwork' || tok === 'compound' || tok === 'rain-event') return 'compound-rain-event-roadwork';
  if (tok === 'weight-recall-audit' || tok === 'weight-recall' || tok === 'recall-audit') return 'weight-recall-audit';
  if (tok === 'building-flood-substation-bi' || tok === 'flood-substation' || tok === 'flood-bi') return 'building-flood-substation-bi';
  if (tok === 'building-elevator-recall-art12' || tok === 'elevator-recall' || tok === 'art12-recall') return 'building-elevator-recall-art12';
  if (tok === 'building-zeb-retrofit-valuation' || tok === 'zeb-retrofit' || tok === 'zeb-noi') return 'building-zeb-retrofit-valuation';
  if (tok === 'hurricane-coastal-surge-bi' || tok === 'hurricane-surge' || tok === 'coastal-surge') return 'hurricane-coastal-surge-bi';
  if (tok === 'carbon-mandate-ll97-epbd' || tok === 'carbon-mandate' || tok === 'll97' || tok === 'epbd') return 'carbon-mandate-ll97-epbd';
  if (tok === 'elevator-recall-statutory-audit' || tok === 'statutory-audit' || tok === 'lift-audit') return 'elevator-recall-statutory-audit';
  return null;
}

export function parseSubEarthVertexParam(searchOrUrl = '', hash = ''): SubEarthVertexScenarioId | null {
  const fromSearch = normalizeSubEarthVertexToken(new URLSearchParams(extractQueryString(searchOrUrl)).get('vertex'));
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeSubEarthVertexToken(new URLSearchParams(hash.slice(qIdx + 1)).get('vertex'));
      if (fromHash) return fromHash;
    }
  }
  return null;
}

function pickNodes(graph: SubEarthSemanticGraphPayload | null, slugs: readonly string[]): SubEarthGraphNode[] {
  if (!graph) return [];
  const wanted = new Set(slugs.map(rid));
  return graph.nodes
    .filter((n) => wanted.has(n.rid))
    .sort((a, b) => a.rid.localeCompare(b.rid));
}

function pickUnifiedNodes(nodes: readonly VertexGraphNode[], slugs: readonly string[]): VertexGraphNode[] {
  const wanted = new Set(slugs.map(rid));
  const seen = new Set<string>();
  const out: VertexGraphNode[] = [];
  for (const n of nodes) {
    if (wanted.has(n.rid) && !seen.has(n.rid)) {
      seen.add(n.rid);
      out.push(n);
    }
  }
  return out.sort((a, b) => {
    const ai = slugs.findIndex((s) => a.rid.endsWith('.' + s));
    const bi = slugs.findIndex((s) => b.rid.endsWith('.' + s));
    return (ai - bi) || a.rid.localeCompare(b.rid);
  });
}

function fallbackTraversalStatutes(
  graph: SubEarthSemanticGraphPayload | null,
  rootSlugs: readonly string[],
  mustIncludeSlugs: readonly string[],
): SubEarthGraphNode[] {
  const byRid = new Map<string, SubEarthGraphNode>();
  if (graph) {
    for (const rootSlug of rootSlugs) {
      const tr = traverseTokyoStationOntology(graph, rid(rootSlug), 5);
      if (tr) {
        for (const s of tr.governingStatutes) {
          byRid.set(s.rid, s);
        }
      }
    }
    for (const s of pickNodes(graph, mustIncludeSlugs)) {
      byRid.set(s.rid, s);
    }
    const priorityRank = (r: string) => {
      const idx = mustIncludeSlugs.findIndex((slug) => r.endsWith('.' + slug));
      return idx >= 0 ? idx : mustIncludeSlugs.length;
    };
    return [...byRid.values()].sort(
      (a, b) => (priorityRank(a.rid) - priorityRank(b.rid)) || a.rid.localeCompare(b.rid),
    );
  }
  return [...byRid.values()].sort((a, b) => a.rid.localeCompare(b.rid));
}

function makeStatuteNodeFromCatalog(lawId: string): DynamicMobilityGraphNode {
  const entry = JP_BUILDING_LIFECYCLE_STATUTES.find((s) => s.lawId === lawId);
  return {
    rid: rid('bim-statute-' + lawId.toLowerCase()),
    domain: 'legal-statute',
    kotobaType: ':legal/StatuteArticle',
    labelJa: entry ? entry.lawName : lawId,
    labelEn: entry ? entry.shortName : lawId,
    summary: entry ? `${entry.lawNo} (${entry.relevantArticles})` : lawId,
    lawId,
    lawNumber: entry?.lawNo,
    articleRef: entry?.relevantArticles,
    epistemicStatus: 'observed',
    piiExcluded: true,
    sourceRef: 'building-bim-lifecycle-statutes',
    license: 'Public Official Statute Metadata (commercialOk)',
  };
}

function makeCorporateNodeFromPack(labelJa: string, jcn: string | undefined, role: string): DynamicMobilityGraphNode {
  return {
    rid: rid('bim-corp-' + (jcn ?? (labelJa.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'entity'))),
    domain: 'corporate',
    kotobaType: ':corp/CorporateEntity',
    labelJa,
    labelEn: role,
    summary: `${role} (${jcn ? 'NTA ' + jcn : 'public metadata'})`,
    corporateNumber: jcn,
    epistemicStatus: 'observed',
    piiExcluded: true,
    sourceRef: 'building-bim-lifecycle-corporates',
    license: 'Public Corporate Number Metadata (commercialOk)',
  };
}

function makeGlobalStatuteNode(st: GlobalBuildingStatuteEntry): DynamicMobilityGraphNode {
  return {
    rid: rid('global-statute-' + st.statuteId.toLowerCase().replace(/[^a-z0-9-]/g, '-')),
    domain: 'legal-statute',
    kotobaType: ':legal/StatuteArticle',
    labelJa: `${st.statuteId} · ${st.title}`,
    labelEn: st.title,
    summary: `${st.authority} (${st.relevantProvisions})`,
    lawId: st.statuteId,
    articleRef: st.relevantProvisions,
    epistemicStatus: 'observed',
    piiExcluded: true,
    sourceRef: st.sourceUrl,
    license: 'Public Official Statute Metadata (commercialOk)',
  };
}

function makeGlobalCorpNode(org: GlobalCorporateIdentifierRef, role: string): DynamicMobilityGraphNode {
  return {
    rid: rid('global-corp-' + org.lei.toLowerCase()),
    domain: 'corporate',
    kotobaType: ':corp/CorporateEntity',
    labelJa: org.legalName,
    labelEn: role,
    summary: `${role} · GLEIF LEI ${org.lei}`,
    corporateNumber: `LEI ${org.lei}`,
    epistemicStatus: 'observed',
    piiExcluded: true,
    sourceRef: 'gleif-iso-17442',
    license: 'GLEIF LEI Public Registry (CC0)',
  };
}

const GLOBAL_CARBON_CAPEX_BY_REGION: Readonly<Record<string, { readonly formatted: string; readonly scope2Pct: number; readonly noiPct: number }>> = Object.freeze({
  'us-nyc-midtown': Object.freeze({ formatted: '$6.2M USD', scope2Pct: 34, noiPct: 3.8 }),
  'gb-london-city': Object.freeze({ formatted: '£4.8M GBP', scope2Pct: 31, noiPct: 3.5 }),
  'fr-paris-ladefense': Object.freeze({ formatted: '€5.4M EUR', scope2Pct: 40, noiPct: 3.6 }),
  'sg-singapore-marina': Object.freeze({ formatted: 'S$7.2M SGD', scope2Pct: 29, noiPct: 3.2 }),
  'au-sydney-cbd': Object.freeze({ formatted: 'A$8.5M AUD', scope2Pct: 33, noiPct: 3.4 }),
  'jp-tokyo-marunouchi': Object.freeze({ formatted: '¥4.8億 JPY', scope2Pct: 28, noiPct: 3.4 }),
});

export function evaluateSubEarthVertexWhatIf(
  input: EvaluateSubEarthVertexInput,
): SubEarthVertexWhatIfResult {
  const { scenarioId, graph, dynamicSnapshot, buildingBimPack, globalBuildingRecord } = input;
  const buildings = input.buildings ?? [];
  const streetObjects = input.streetObjects ?? [];

  // Phase 7B Multi-Jurisdiction Compound What-if (works across all 6 flagship cities!)
  if (
    scenarioId === 'hurricane-coastal-surge-bi'
    || scenarioId === 'carbon-mandate-ll97-epbd'
    || scenarioId === 'elevator-recall-statutory-audit'
  ) {
    const regionId = globalBuildingRecord?.regionId
      ?? (buildingBimPack ? 'jp-tokyo-marunouchi' : (input.activeRegionId ?? 'us-nyc-midtown'));
    const cityUi = GLOBAL_CITY_UI_DESCRIPTORS[regionId] ?? GLOBAL_CITY_UI_DESCRIPTORS['us-nyc-midtown'];

    // Delegate Tokyo cleanly to Phase 6B evaluators when a Tokyo pack is active
    if (regionId === 'jp-tokyo-marunouchi' && !globalBuildingRecord) {
      const mapped: SubEarthVertexScenarioId = scenarioId === 'hurricane-coastal-surge-bi'
        ? 'building-flood-substation-bi'
        : scenarioId === 'carbon-mandate-ll97-epbd'
          ? 'building-zeb-retrofit-valuation'
          : 'building-elevator-recall-art12';
      const delegated = evaluateSubEarthVertexWhatIf({ ...input, scenarioId: mapped });
      return {
        ...delegated,
        scenarioId,
        buildingWhatIf: delegated.buildingWhatIf
          ? { ...delegated.buildingWhatIf, regionId: 'jp-tokyo-marunouchi', jurisdiction: 'JP' }
          : undefined,
      };
    }

    const gb = globalBuildingRecord;
    const bId = gb?.buildingId ?? (cityUi.defaultBuildingId ?? 'one-world-trade-center');
    const bName = gb?.nameEn ?? cityUi.cityNameEn;
    const bRid = gb?.buildingRid ?? rid('global-bldg-' + bId);
    const equip = gb?.equipmentAssets ?? [];
    const policies = gb?.insurancePolicies ?? [];
    const contracts = gb?.contracts ?? [];
    const statutes = gb?.statutes ?? [];
    const intlRegionId = gb?.regionId ?? (regionId === 'jp-tokyo-marunouchi' || regionId === 'global-195-fallback' ? 'us-nyc-midtown' : regionId);
    const intlBuildingId = gb?.buildingId ?? 'one-world-trade-center';

    if (scenarioId === 'hurricane-coastal-surge-bi') {
      const severity = input.buildingParams?.floodDepthMeters ?? 1.4;
      const backupGenHours = equip.find((e) => e.category === 'backup-generator')?.backupFuelHours ?? 48;
      const globalCore = evaluateGlobalCompoundWhatIf({
        scenario: 'flood-coastal-power-bi',
        regionId: intlRegionId,
        buildingId: intlBuildingId,
        hazardSeverityLevel: severity,
        backupGenHours,
        affectedEquipment: equip,
        insurancePolicies: policies,
        contracts,
        statutes,
      });
      const targetCats: BuildingEquipmentAsset['category'][] = ['cubicle-power', 'backup-generator', 'water-pump', 'dhc-heat'];
      const highlightedAssets = equip.filter((e) => targetCats.includes(e.category));
      const forceMajeureClauseCount = contracts.filter((c) => c.forceMajeureRentRelief === true).length;
      const triggeredStatutes = statutes.filter(
        (s) => globalCore.triggeredStatuteIds.includes(s.statuteId) || s.domainScope === 'hazard-zoning' || s.domainScope === 'insurance-liability',
      );
      const governingStatutes = (triggeredStatutes.length > 0 ? triggeredStatutes : statutes.slice(0, 4)).map(makeGlobalStatuteNode);
      const corpMap = new Map<string, DynamicMobilityGraphNode>();
      for (const a of highlightedAssets) corpMap.set(a.manufacturer.lei, makeGlobalCorpNode(a.manufacturer, 'MEP OEM'));
      for (const pol of policies) {
        if (pol.coversFlood || pol.coversBusinessInterruption) corpMap.set(pol.insurer.lei, makeGlobalCorpNode(pol.insurer, 'Insurer'));
      }
      const affectedCorporates = [...corpMap.values()].slice(0, 5);

      return {
        scenarioId,
        title: `高潮・豪雨浸水 ${severity.toFixed(1)}m × 地下受変電 × BI 保険 (${bName})`,
        subtitle: `${cityUi.hazardAgencyShort} · B4–B1 地下電気室浸水・非常用発電 ${backupGenHours}h・BI 保険 & 契約影響（提案のみ）`,
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        deterministic: true,
        metrics: {
          primaryCount: backupGenHours,
          primaryLabel: 'Backup Gen h',
          secondaryCount: forceMajeureClauseCount,
          secondaryLabel: 'FM / BI Clauses',
          statuteCount: governingStatutes.length,
          corporateCount: affectedCorporates.length,
        },
        impactedRoadRids: [],
        impactedBuildingRids: [bRid],
        impactedSiteRids: [],
        impactedEquipmentRids: highlightedAssets.map((a) => rid('mep-' + a.assetId)),
        buildingWhatIf: {
          buildingId: bId,
          buildingNameJa: bName,
          regionId,
          jurisdiction: cityUi.jurisdiction,
          riskLevel: globalCore.riskLevel,
          highlightedStoreyTiers: ['underground'],
          highlightedEquipmentCategories: targetCats,
          highlightedEquipmentAssetIds: highlightedAssets.map((a) => a.assetId),
          insuranceExclusionWarnings: globalCore.insuranceExclusionWarnings,
          impactedContractIds: globalCore.impactedContractIds,
          triggeredStatuteLawIds: globalCore.triggeredStatuteIds,
          globalCoreResult: globalCore,
          floodDepthMeters: severity,
          backupGenHours,
          forceMajeureClauseCount,
        },
        governingStatutes,
        affectedTenders: [],
        affectedCorporates,
        affectedCommodities: [],
        affectedPermits: [],
        governedBuildings: gb ? [{
          rid: bRid,
          nameJa: gb.nameEn,
          zoningCode: gb.zoningCode,
          heightMeters: gb.heightMeters,
          hasActiveConstruction: false,
        }] : [],
        explanationRules: [
          `${cityUi.hazardAgencyShort}: 想定浸水深 ${severity.toFixed(1)}m により B4–B1 地下スラブと受変電・排水ポンプ・非常用発電 (${backupGenHours}h) を 3D ハイライト (riskLevel: ${globalCore.riskLevel})。`,
          `不可抗力条項契約 ${forceMajeureClauseCount} 件（Tier 3 E2EE はメタデータのみ・0 B public leak）および GLEIF LEI 検証済み引受保険会社・設備 OEM を照合。`,
          ...globalCore.insuranceExclusionWarnings.map((w) => `⚠ Insurance check: ${w}`),
          `適用法規 (${cityUi.jurisdiction}): ${globalCore.triggeredStatuteIds.join(', ') || cityUi.statutoryCodeShort}`,
          'proposalOnly · grantsAuthority: false · Data != Authority（決定論的シミュレーション提案）',
        ],
      };
    }

    if (scenarioId === 'carbon-mandate-ll97-epbd') {
      const globalCore = evaluateGlobalCompoundWhatIf({
        scenario: 'netzero-carbon-retrofit-compliance',
        regionId: intlRegionId,
        buildingId: intlBuildingId,
        affectedEquipment: equip,
        insurancePolicies: policies,
        contracts,
        statutes,
      });
      const capexInfo = GLOBAL_CARBON_CAPEX_BY_REGION[regionId] ?? GLOBAL_CARBON_CAPEX_BY_REGION['us-nyc-midtown']!;
      const targetCats: BuildingEquipmentAsset['category'][] = ['hvac-chiller', 'dhc-heat'];
      const highlightedAssets = equip.filter((e) => targetCats.includes(e.category));
      const triggeredStatutes = statutes.filter(
        (s) => globalCore.triggeredStatuteIds.includes(s.statuteId) || s.domainScope === 'carbon-esg' || s.domainScope === 'building-safety',
      );
      const governingStatutes = (triggeredStatutes.length > 0 ? triggeredStatutes : statutes.slice(0, 4)).map(makeGlobalStatuteNode);
      const corpMap = new Map<string, DynamicMobilityGraphNode>();
      for (const aec of gb?.aecSupplyChain ?? []) corpMap.set(aec.organization.lei, makeGlobalCorpNode(aec.organization, aec.role));
      for (const a of highlightedAssets) corpMap.set(a.manufacturer.lei, makeGlobalCorpNode(a.manufacturer, 'HVAC OEM'));
      for (const pol of policies) {
        if (pol.kind === 'car-ear-construction' || pol.kind === 'fire-all-risk') {
          corpMap.set(pol.insurer.lei, makeGlobalCorpNode(pol.insurer, 'Insurer'));
        }
      }
      const affectedCorporates = [...corpMap.values()].slice(0, 5);
      const noiPct = input.buildingParams?.expectedNoiDeltaPercent ?? capexInfo.noiPct;

      return {
        scenarioId,
        title: `炭素・省エネ規制改修 — ${cityUi.carbonCodeShort} (${bName})`,
        subtitle: `外装カーテンウォール・空調チラー高効率化 CAPEX ${capexInfo.formatted} vs Scope 2 -${capexInfo.scope2Pct}% / NOI +${noiPct}%（提案のみ）`,
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        deterministic: true,
        metrics: {
          primaryCount: capexInfo.scope2Pct,
          primaryLabel: 'Scope 2 削減%',
          secondaryCount: Math.round(noiPct * 10) / 10,
          secondaryLabel: 'NOI Uplift %',
          statuteCount: governingStatutes.length,
          corporateCount: affectedCorporates.length,
        },
        impactedRoadRids: [],
        impactedBuildingRids: [bRid],
        impactedSiteRids: [],
        impactedEquipmentRids: highlightedAssets.map((a) => rid('mep-' + a.assetId)),
        buildingWhatIf: {
          buildingId: bId,
          buildingNameJa: bName,
          regionId,
          jurisdiction: cityUi.jurisdiction,
          riskLevel: globalCore.riskLevel === 'low' ? 'elevated' : globalCore.riskLevel,
          highlightedStoreyTiers: ['podium-retail', 'office-tower', 'rooftop-mech'],
          highlightedEquipmentCategories: targetCats,
          highlightedEquipmentAssetIds: highlightedAssets.map((a) => a.assetId),
          insuranceExclusionWarnings: globalCore.insuranceExclusionWarnings,
          impactedContractIds: globalCore.impactedContractIds,
          triggeredStatuteLawIds: globalCore.triggeredStatuteIds,
          globalCoreResult: globalCore,
          capexFormatted: capexInfo.formatted,
          scope2ReductionPct: capexInfo.scope2Pct,
          noiUpliftPct: noiPct,
        },
        governingStatutes,
        affectedTenders: [],
        affectedCorporates,
        affectedCommodities: [],
        affectedPermits: [],
        governedBuildings: gb ? [{
          rid: bRid,
          nameJa: gb.nameEn,
          zoningCode: gb.zoningCode,
          heightMeters: gb.heightMeters,
          hasActiveConstruction: false,
        }] : [],
        explanationRules: [
          `${cityUi.carbonCodeShort} (${cityUi.jurisdiction}): 外装ファサード・高層オフィス・屋上チラーを 3D ハイライト。試算 CAPEX ${capexInfo.formatted} で Scope 2 -${capexInfo.scope2Pct}% / NOI +${noiPct}%。`,
          `影響契約 ${globalCore.impactedContractIds.length} 件（PPA / Design-Build / FM）と GLEIF LEI 検証済み施工・空調 OEM・保険会社を抽出。`,
          ...globalCore.insuranceExclusionWarnings.map((w) => `⚠ Coverage note: ${w}`),
          `Murakumo Qwen4 caption: ${cityUi.captionEn}`,
          'proposalOnly · grantsAuthority: false · Data != Authority（投資助言・法定適合認定ではありません）',
        ],
      };
    }

    // elevator-recall-statutory-audit
    const globalCore = evaluateGlobalCompoundWhatIf({
      scenario: 'lift-recall-overdue-inspection',
      regionId: intlRegionId,
      buildingId: intlBuildingId,
      affectedEquipment: equip,
      insurancePolicies: policies,
      contracts,
      statutes,
    });
    const elevators = equip.filter((e) => e.category === 'elevator');
    const overdueOrRecalledCount = elevators.filter((e) => e.inspectionOverdue || Boolean(e.activeRecallNoticeId)).length;
    const exclusionPoliciesCount = policies.filter((p) => p.excludesUninspectedEquipment).length;
    const warnings = globalCore.insuranceExclusionWarnings.length > 0
      ? globalCore.insuranceExclusionWarnings
      : policies
          .filter((p) => p.excludesUninspectedEquipment)
          .slice(0, 2)
          .map((p) => `Simulated exclusion check: ${p.policyId} (${p.insurer.legalName}) excludes overdue uninspected lifts`);
    const triggeredStatutes = statutes.filter(
      (s) => globalCore.triggeredStatuteIds.includes(s.statuteId) || s.domainScope === 'building-safety' || s.domainScope === 'insurance-liability',
    );
    const governingStatutes = (triggeredStatutes.length > 0 ? triggeredStatutes : statutes.slice(0, 4)).map(makeGlobalStatuteNode);
    const corpMap = new Map<string, DynamicMobilityGraphNode>();
    for (const e of elevators) corpMap.set(e.manufacturer.lei, makeGlobalCorpNode(e.manufacturer, 'Lift OEM'));
    for (const pol of policies) {
      if (pol.excludesUninspectedEquipment) corpMap.set(pol.insurer.lei, makeGlobalCorpNode(pol.insurer, 'Insurer'));
    }
    const affectedCorporates = [...corpMap.values()].slice(0, 5);

    return {
      scenarioId,
      title: `昇降機リコール × 法定点検超過 × 保険免責 (${bName})`,
      subtitle: `${cityUi.statutoryCodeShort} · 昇降機コア点検・未点検免責条項リスク評価（提案のみ）`,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: overdueOrRecalledCount || Math.max(1, elevators.length),
        primaryLabel: overdueOrRecalledCount > 0 ? 'Overdue / Recall' : 'Lift Banks',
        secondaryCount: exclusionPoliciesCount,
        secondaryLabel: 'Exclusion Policies',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids: [],
      impactedBuildingRids: [bRid],
      impactedSiteRids: [],
      impactedEquipmentRids: elevators.map((a) => rid('mep-' + a.assetId)),
      buildingWhatIf: {
        buildingId: bId,
        buildingNameJa: bName,
        regionId,
        jurisdiction: cityUi.jurisdiction,
        riskLevel: globalCore.riskLevel === 'low' ? 'elevated' : globalCore.riskLevel,
        highlightedStoreyTiers: ['podium-retail', 'mechanical-transfer', 'office-tower'],
        highlightedEquipmentCategories: ['elevator'],
        highlightedEquipmentAssetIds: elevators.map((a) => a.assetId),
        insuranceExclusionWarnings: warnings,
        impactedContractIds: globalCore.impactedContractIds,
        triggeredStatuteLawIds: globalCore.triggeredStatuteIds,
        globalCoreResult: globalCore,
      },
      governingStatutes,
      affectedTenders: [],
      affectedCorporates,
      affectedCommodities: [],
      affectedPermits: [],
      governedBuildings: gb ? [{
        rid: bRid,
        nameJa: gb.nameEn,
        zoningCode: gb.zoningCode,
        heightMeters: gb.heightMeters,
        hasActiveConstruction: false,
      }] : [],
      explanationRules: [
        overdueOrRecalledCount > 0
          ? `${cityUi.statutoryCodeShort}: 超過・リコール該当の昇降機 ${overdueOrRecalledCount} 基を検出し中央コアを 3D 赤色強調 (riskLevel: ${globalCore.riskLevel})。`
          : `${cityUi.statutoryCodeShort}: 現行点検は期日内ですが、超過時の保険免責波及を試算表示。`,
        `excludesUninspectedEquipment=true の保険証券 ${exclusionPoliciesCount} 件および GLEIF LEI 検証済み昇降機 OEM・引受保険会社を照合。`,
        'proposalOnly · grantsAuthority: false · Data != Authority（行政処分・法的責任認定ではありません）',
      ],
    };
  }

  if (
    scenarioId === 'building-flood-substation-bi'
    || scenarioId === 'building-elevator-recall-art12'
    || scenarioId === 'building-zeb-retrofit-valuation'
  ) {
    const bId = buildingBimPack?.buildingId ?? 'marunouchi-building';
    const bName = buildingBimPack?.nameJa ?? '丸の内ビルディング（丸ビル）';
    const phase4Rid = buildingBimPack?.phase4BuildingRid ?? rid('bldg-marubiru');
    const equip = buildingBimPack?.equipmentAssets ?? [];
    const policies = buildingBimPack?.insurancePolicies ?? [];
    const contracts = buildingBimPack?.contracts ?? [];
    const valuation = buildingBimPack?.ownershipValuation;

    if (scenarioId === 'building-flood-substation-bi') {
      const floodDepthMeters = input.buildingParams?.floodDepthMeters ?? 1.5;
      const backupGen = equip.find((e) => e.category === 'backup-generator');
      const backupGenHours = backupGen?.backupFuelHours ?? 48;
      const coreResult = evaluateBuildingCompoundWhatIf({
        scenario: 'flood-substation-bi',
        buildingId: bId,
        floodDepthMeters,
        backupGenHours,
        affectedEquipment: equip,
        insurancePolicies: policies,
        contracts,
      });
      const lawIds = [...new Set([
        ...coreResult.triggeredStatuteLawIds,
        '323AC1000000186', // 消防法
        '339AC0000000170', // 電気事業法
        '129AC0000000089', // 民法
        '325AC0000000201', // 建築基準法
        '420AC0000000056', // 保険法
      ])];
      const governingStatutes = lawIds.map(makeStatuteNodeFromCatalog);
      const targetCats: BuildingEquipmentAsset['category'][] = ['cubicle-power', 'backup-generator', 'water-pump', 'dhc-heat'];
      const highlightedAssets = equip.filter((e) => targetCats.includes(e.category));
      const forceMajeureClauseCount = contracts.filter((c) => c.forceMajeureRentRelief === true).length;
      const corpMap = new Map<string, DynamicMobilityGraphNode>();
      for (const a of highlightedAssets) {
        if (a.manufacturerCorporateNumber) {
          corpMap.set(a.manufacturerCorporateNumber, makeCorporateNodeFromPack(a.manufacturerNameJa, a.manufacturerCorporateNumber, '設備メーカー'));
        }
      }
      for (const pol of policies) {
        if ((pol.coversFlood || pol.coversBusinessInterruption) && pol.insurerCorporateNumber13) {
          corpMap.set(pol.insurerCorporateNumber13, makeCorporateNodeFromPack(pol.insurerNameJa, pol.insurerCorporateNumber13, '引受保険会社'));
        }
      }
      const affectedCorporates = [...corpMap.values()].slice(0, 5);

      return {
        scenarioId,
        title: `浸水 ${floodDepthMeters.toFixed(1)}m × 地下受変電 × BI 保険 (${bName})`,
        subtitle: 'B4F–B1F 地下電気室浸水・非常用発電稼働・不可抗力賃料減免・営業中断補償シミュレーション（提案のみ）',
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        deterministic: true,
        metrics: {
          primaryCount: backupGenHours,
          primaryLabel: '非常用発電h',
          secondaryCount: forceMajeureClauseCount,
          secondaryLabel: '免責/減免契約',
          statuteCount: governingStatutes.length,
          corporateCount: affectedCorporates.length,
        },
        impactedRoadRids: buildingBimPack ? [buildingBimPack.frontageRoadRid] : [],
        impactedBuildingRids: [phase4Rid],
        impactedSiteRids: [],
        impactedEquipmentRids: highlightedAssets.map((a) => rid('mep-' + a.assetId)),
        buildingWhatIf: {
          buildingId: bId,
          buildingNameJa: bName,
          riskLevel: coreResult.riskLevel,
          highlightedStoreyTiers: ['underground'],
          highlightedEquipmentCategories: targetCats,
          highlightedEquipmentAssetIds: highlightedAssets.map((a) => a.assetId),
          insuranceExclusionWarnings: coreResult.insuranceExclusionWarnings,
          impactedContractIds: coreResult.impactedContractIds,
          triggeredStatuteLawIds: lawIds,
          coreResult,
          floodDepthMeters,
          backupGenHours,
          forceMajeureClauseCount,
        },
        governingStatutes,
        affectedTenders: [],
        affectedCorporates,
        affectedCommodities: [],
        affectedPermits: [],
        governedBuildings: buildingBimPack ? [{
          rid: phase4Rid,
          nameJa: bName,
          zoningCode: buildingBimPack.zoningCode,
          heightMeters: buildingBimPack.heightMeters,
          hasActiveConstruction: false,
        }] : [],
        explanationRules: [
          `想定浸水深 ${floodDepthMeters.toFixed(1)}m により B4F–B1F 地下受変電キュービクル・排水ポンプ・熱源設備を 3D ハイライト（riskLevel: ${coreResult.riskLevel}）。`,
          `非常用発電機（BCP 燃料想定 ${backupGenHours}h）切替と、不可抗力賃料減免条項を含む契約 ${forceMajeureClauseCount} 件（Tier 3 E2EE はメタデータのみ参照・本文 0 B）を抽出。`,
          ...coreResult.insuranceExclusionWarnings.map((w) => `保険免責警告: ${w}`),
          '消防法 (323AC1000000186)・電気事業法 (339AC0000000170)・民法 (129AC0000000089)・建築基準法 (325AC0000000201) を参照法令として紐付け。',
          'proposalOnly · grantsAuthority: false · Data != Authority（決定論的提案であり保険金支払・法的判断ではありません）',
        ],
      };
    }

    if (scenarioId === 'building-elevator-recall-art12') {
      const coreResult = evaluateBuildingCompoundWhatIf({
        scenario: 'elevator-recall-overdue-inspection',
        buildingId: bId,
        affectedEquipment: equip,
        insurancePolicies: policies,
        contracts,
      });
      const lawIds = [...new Set([
        ...coreResult.triggeredStatuteLawIds,
        '325AC0000000201', // 建築基準法 第12条
        '129AC0000000089', // 民法 第717条
        '420AC0000000056', // 保険法
      ])];
      const governingStatutes = lawIds.map(makeStatuteNodeFromCatalog);
      const elevators = equip.filter((e) => e.category === 'elevator');
      const overdueOrRecalledCount = elevators.filter((e) => e.inspectionOverdue || Boolean(e.activeRecallNoticeId)).length;
      const exclusionPoliciesCount = policies.filter((p) => p.excludesUninspectedEquipment).length;
      const simulatedWarnings = coreResult.insuranceExclusionWarnings.length > 0
        ? coreResult.insuranceExclusionWarnings
        : policies
            .filter((p) => p.excludesUninspectedEquipment && (p.kind === 'elevator-liability' || p.kind === 'facility-liability'))
            .map((p) => `仮説シミュレーション: 12条点検超過時は ${p.policyId} の未点検免責条項が適用される可能性`);

      const corpMap = new Map<string, DynamicMobilityGraphNode>();
      for (const e of elevators) {
        if (e.manufacturerCorporateNumber) {
          corpMap.set(e.manufacturerCorporateNumber, makeCorporateNodeFromPack(e.manufacturerNameJa, e.manufacturerCorporateNumber, '昇降機メーカー/保守'));
        }
      }
      for (const pol of policies) {
        if (pol.excludesUninspectedEquipment && pol.insurerCorporateNumber13) {
          corpMap.set(pol.insurerCorporateNumber13, makeCorporateNodeFromPack(pol.insurerNameJa, pol.insurerCorporateNumber13, '引受保険会社'));
        }
      }
      const affectedCorporates = [...corpMap.values()].slice(0, 5);

      return {
        scenarioId,
        title: `昇降機リコール × 12条点検超過 × 免責 (${bName})`,
        subtitle: '建築基準法第12条定期検査・民法第717条工作物責任・未点検免責条項リスク評価（提案のみ）',
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        deterministic: true,
        metrics: {
          primaryCount: overdueOrRecalledCount || 1,
          primaryLabel: overdueOrRecalledCount > 0 ? '超過/リコール機' : '試算対象バンク',
          secondaryCount: exclusionPoliciesCount,
          secondaryLabel: '免責条項保険',
          statuteCount: governingStatutes.length,
          corporateCount: affectedCorporates.length,
        },
        impactedRoadRids: [],
        impactedBuildingRids: [phase4Rid],
        impactedSiteRids: [],
        impactedEquipmentRids: elevators.map((a) => rid('mep-' + a.assetId)),
        buildingWhatIf: {
          buildingId: bId,
          buildingNameJa: bName,
          riskLevel: coreResult.riskLevel === 'low' ? 'elevated' : coreResult.riskLevel,
          highlightedStoreyTiers: ['podium-retail', 'mechanical-transfer', 'office-tower'],
          highlightedEquipmentCategories: ['elevator'],
          highlightedEquipmentAssetIds: elevators.map((a) => a.assetId),
          insuranceExclusionWarnings: simulatedWarnings,
          impactedContractIds: coreResult.impactedContractIds,
          triggeredStatuteLawIds: lawIds,
          coreResult,
        },
        governingStatutes,
        affectedTenders: [],
        affectedCorporates,
        affectedCommodities: [],
        affectedPermits: [],
        governedBuildings: buildingBimPack ? [{
          rid: phase4Rid,
          nameJa: bName,
          zoningCode: buildingBimPack.zoningCode,
          heightMeters: buildingBimPack.heightMeters,
          hasActiveConstruction: false,
        }] : [],
        explanationRules: [
          overdueOrRecalledCount > 0
            ? `対象棟にリコール確認/定期検査超過フラグ付きの昇降機設備 ${overdueOrRecalledCount} 件を検出（riskLevel: ${coreResult.riskLevel}）。中央コア縦動線を赤色強調。`
            : '現行データでは昇降機点検は期日内ですが、仮に12条点検が超過した場合の免責波及を試算表示。',
          `excludesUninspectedEquipment=true の保険証券 ${exclusionPoliciesCount} 件が未点検設備免責警告の対象。`,
          '建築基準法 第12条 (325AC0000000201)・民法 第717条 (129AC0000000089)・保険法 (420AC0000000056) を根拠法令として提示。',
          'proposalOnly · grantsAuthority: false · Data != Authority（行政処分・法的責任認定ではありません）',
        ],
      };
    }

    // building-zeb-retrofit-valuation
    const capexYen = input.buildingParams?.capexYen ?? 480_000_000;
    const noiUpliftPct = input.buildingParams?.expectedNoiDeltaPercent ?? 3.4;
    const scope2ReductionPct = 28;
    const coreResult = evaluateBuildingCompoundWhatIf({
      scenario: 'zeb-retrofit-valuation',
      buildingId: bId,
      affectedEquipment: equip,
      insurancePolicies: policies,
      contracts,
      capexYen,
      expectedNoiDeltaPercent: noiUpliftPct,
    });
    const lawIds = [...new Set([
      ...coreResult.triggeredStatuteLawIds,
      '354AC0000000049', // 省エネ法
      '343AC0000000097', // 大気汚染防止法
      '325AC0000000201', // 建築基準法
      '324AC0000000100', // 建設業法
    ])];
    const governingStatutes = lawIds.map(makeStatuteNodeFromCatalog);
    const targetCats: BuildingEquipmentAsset['category'][] = ['hvac-chiller', 'dhc-heat'];
    const highlightedAssets = equip.filter((e) => targetCats.includes(e.category));
    const corpMap = new Map<string, DynamicMobilityGraphNode>();
    for (const aec of buildingBimPack?.aecSupplyChain ?? []) {
      if (aec.corporateNumber13) {
        corpMap.set(aec.corporateNumber13, makeCorporateNodeFromPack(aec.organizationNameJa, aec.corporateNumber13, aec.role));
      }
    }
    for (const a of highlightedAssets) {
      if (a.manufacturerCorporateNumber) {
        corpMap.set(a.manufacturerCorporateNumber, makeCorporateNodeFromPack(a.manufacturerNameJa, a.manufacturerCorporateNumber, '空調/熱源メーカー'));
      }
    }
    const affectedCorporates = [...corpMap.values()].slice(0, 5);
    const rosenkaMan = valuation?.rosenkaYenPerSqm ? Math.round(valuation.rosenkaYenPerSqm / 10_000) : 3250;

    return {
      scenarioId,
      title: `ZEB 改修 × 路線価 × NOI/鑑定額 (${bName})`,
      subtitle: `外装WWR・空調チラー高効率化 CAPEX ${Math.round(capexYen / 100_000_000 * 10) / 10}億円 vs Scope 2 -${scope2ReductionPct}% / NOI +${noiUpliftPct}%（提案のみ）`,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: scope2ReductionPct,
        primaryLabel: 'Scope2削減%',
        secondaryCount: rosenkaMan,
        secondaryLabel: '路線価万円/m²',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids: buildingBimPack ? [buildingBimPack.frontageRoadRid] : [],
      impactedBuildingRids: [phase4Rid],
      impactedSiteRids: [],
      impactedEquipmentRids: highlightedAssets.map((a) => rid('mep-' + a.assetId)),
      buildingWhatIf: {
        buildingId: bId,
        buildingNameJa: bName,
        riskLevel: coreResult.riskLevel,
        highlightedStoreyTiers: ['podium-retail', 'office-tower', 'rooftop-mech'],
        highlightedEquipmentCategories: targetCats,
        highlightedEquipmentAssetIds: highlightedAssets.map((a) => a.assetId),
        insuranceExclusionWarnings: coreResult.insuranceExclusionWarnings,
        impactedContractIds: coreResult.impactedContractIds,
        triggeredStatuteLawIds: lawIds,
        coreResult,
        capexYen,
        scope2ReductionPct,
        landPriceYenPerSqm: valuation?.landPriceYenPerSqm,
        rosenkaYenPerSqm: valuation?.rosenkaYenPerSqm,
        noiUpliftPct,
      },
      governingStatutes,
      affectedTenders: [],
      affectedCorporates,
      affectedCommodities: [],
      affectedPermits: [],
      governedBuildings: buildingBimPack ? [{
        rid: phase4Rid,
        nameJa: bName,
        zoningCode: buildingBimPack.zoningCode,
        heightMeters: buildingBimPack.heightMeters,
        hasActiveConstruction: false,
      }] : [],
      explanationRules: [
        `改修 CAPEX ${(capexYen / 100_000_000).toFixed(1)}億円 に対し Scope 2 排出量 -${scope2ReductionPct}%、想定 NOI +${noiUpliftPct}%（参考路線価 ${rosenkaMan.toLocaleString()}万円/m²）を試算。`,
        `対象改修階層（商業ポディウム・高層オフィス外装・屋上冷却塔/チラー）と影響契約 ${coreResult.impactedContractIds.length} 件（DB/PPA/FM）を強調。`,
        '省エネ法 (354AC0000000049)・大気汚染防止法 第18条の15 (343AC0000000097: 事前アスベスト調査)・建設業法 (324AC0000000100) を抽出。',
        'proposalOnly · grantsAuthority: false · Data != Authority（不動産鑑定評価・投資助言ではありません）',
      ],
    };
  }

  if (scenarioId === 'compound-rain-event-roadwork') {
    const precipitationMmH = input.compoundParams?.precipitationMmH ?? 35;
    const windSpeedMs = input.compoundParams?.windSpeedMs ?? 12.5;
    const eventAttendance = input.compoundParams?.eventAttendance ?? 4800;
    const roadworkLaneReductionPct = input.compoundParams?.roadworkLaneReductionPct ?? 50;

    const sotoboriLink = dynamicSnapshot?.trafficLinks.find((t) => t.rid.endsWith('traffic-sotobori-nb'));
    const baseTrafficSpeedKmH = sotoboriLink?.avgSpeedKmH ?? 22.4;
    const undergroundShiftPct = clamp(Math.round((precipitationMmH * 1.45 + windSpeedMs * 1.6) * 10) / 10, 0, 85);
    const rainFactor = Math.max(0.35, 1 - precipitationMmH * 0.006);
    const laneFactor = Math.max(0.2, 1 - (roadworkLaneReductionPct / 100) * 0.58);
    const projectedTrafficSpeedKmH = Math.round(baseTrafficSpeedKmH * rainFactor * laneFactor * 10) / 10;
    const busDelayMinEstimate = Math.round((baseTrafficSpeedKmH / Math.max(4, projectedTrafficSpeedKmH) - 1) * 8.5 * 10) / 10;
    const craneWindHaltRecommended = windSpeedMs >= 10;
    const compositeStressScore = Math.round(
      clamp(
        precipitationMmH * 0.75
          + windSpeedMs * 1.4
          + (eventAttendance / 1000) * 2.2
          + roadworkLaneReductionPct * 0.48
          + undergroundShiftPct * 0.22,
        0,
        100,
      ) * 10,
    ) / 10;

    const merged = mergeSubEarthSemanticGraphs(graph, dynamicSnapshot?.graph ?? null);
    const statuteSlugs = [
      'statute-rta-art77',
      'statute-road-act-art32',
      'statute-fire-art17',
      'statute-vcl-art3',
      'statute-isha-art37',
    ];
    const governingStatutes = pickUnifiedNodes(merged.nodes, statuteSlugs);
    const affectedCorporates = pickUnifiedNodes(merged.nodes, [
      'corp-kajima',
      'corp-hino',
      'corp-jr-east',
      'corp-hinomaru',
    ]);
    const affectedCommodities = pickUnifiedNodes(merged.nodes, ['unspsc-22101600', 'unspsc-46161500']);
    const affectedTenders = pickUnifiedNodes(merged.nodes, ['tender-sotobori-2026']);
    const affectedPermits = pickUnifiedNodes(merged.nodes, ['permit-marunouchi-rta77-yaesu', 'permit-mlit-ro32-sotobori']);

    const impactedUndergroundRids = [
      rid('ug-yaechika'),
      rid('ug-marunouchi-central'),
      rid('ug-gyoko-gallery'),
      rid('ug-otemachi-connector'),
    ];
    const impactedRoadRids = [
      rid('road-sotobori-dori'),
      rid('road-yaesu-dori'),
      rid('road-gyoko-dori'),
    ];
    const impactedTrafficLinkRids = [
      rid('traffic-sotobori-nb'),
      rid('traffic-sotobori-sb'),
      rid('traffic-yaesu'),
    ];
    const impactedEventRids = [rid('event-tokyo-intl-forum-expo')];
    const impactedSiteRids = [rid('site-sotobori-paving'), rid('site-yaesu-2-mid')];
    const impactedEquipmentRids = [rid('equip-yaesu-crane-01')];
    const impactedBuildingRids = [
      rid('bldg-yaesu-2-mid-redev-tower'),
      rid('bldg-tokyo-station-marunouchi'),
      rid('bldg-grantokyo-north'),
    ];
    const impactedVehicleRids = [
      rid('vehicle-toei-bus-to05'),
      rid('vehicle-hyp-yaesu-dump'),
      rid('vehicle-hyp-sotobori-ev-truck'),
    ];
    const affectedVehicles = (dynamicSnapshot?.vehicles ?? []).filter((v) => impactedVehicleRids.includes(v.rid));

    return {
      scenarioId,
      title: '複合シナリオ：豪雨 (35mm/h) × 国際フォーラム終演 × 外堀通り工事',
      subtitle: '地下街人流シフト・道路速度低下・バス遅延・強風クレーン停止判定（提案のみ）',
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: Math.round(undergroundShiftPct),
        primaryLabel: '地下シフト%',
        secondaryCount: Math.round(projectedTrafficSpeedKmH),
        secondaryLabel: '予測速度km/h',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids,
      impactedBuildingRids,
      impactedSiteRids,
      impactedEquipmentRids,
      impactedUndergroundRids,
      impactedVehicleRids,
      impactedEventRids,
      impactedTrafficLinkRids,
      affectedVehicles,
      compoundMetrics: {
        precipitationMmH,
        windSpeedMs,
        eventAttendance,
        roadworkLaneReductionPct,
        undergroundShiftPct,
        projectedTrafficSpeedKmH,
        baseTrafficSpeedKmH,
        craneWindHaltRecommended,
        vehicleWeightLimitExceeded: false,
        recallAuditCount: 0,
        compositeStressScore,
        busDelayMinEstimate,
      },
      governingStatutes,
      affectedTenders,
      affectedCorporates,
      affectedCommodities,
      affectedPermits,
      governedBuildings: buildings
        .filter((b) => impactedBuildingRids.includes(b.rid))
        .map((b) => ({
          rid: b.rid,
          nameJa: b.nameJa,
          zoningCode: b.zoningCode,
          heightMeters: b.heightMeters,
          hasActiveConstruction: b.hasActiveConstruction,
        })),
      explanationRules: [
        `豪雨 ${precipitationMmH}mm/h・風速 ${windSpeedMs}m/s × 東京国際フォーラム ${eventAttendance.toLocaleString()}名終演で歩行者 ${undergroundShiftPct}% がヤエチカ・丸の内地下通路へシフト想定（k≥15 匿名集計のみ）。`,
        `外堀通り 1車線規制 (${roadworkLaneReductionPct}%) により平均速度 ${baseTrafficSpeedKmH} → ${projectedTrafficSpeedKmH} km/h（都営バス 都05 遅延試算 +${busDelayMinEstimate} 分）。`,
        craneWindHaltRecommended
          ? '強風閾値超過 (≥10 m/s)：タワークレーン #1 [hypothesis] の作業中止検討を提示（労働安全衛生法 347AC0000000057）。'
          : '風速はクレーン強風中止閾値未満。',
        '道路交通法 第77条 (335AC0000000105)・道路法 (327AC1000000180)・消防法 (323AC1000000186)・車両制限令 (336CO0000000265) をトリガー法令として抽出。',
        'proposalOnly · grantsAuthority: false · Data != Authority（決定論的シミュレーション提案）',
      ],
    };
  }

  if (scenarioId === 'weight-recall-audit') {
    const vehicles = dynamicSnapshot?.vehicles ?? [];
    const models = dynamicSnapshot?.vehicleModels ?? [];
    const recalls = dynamicSnapshot?.recalls ?? [];
    const modelByRid = new Map(models.map((m) => [m.rid, m] as const));
    const recallByModelRid = new Map(recalls.map((r) => [r.modelRid, r] as const));

    const flaggedVehicles = vehicles.filter((v) => {
      const m = modelByRid.get(v.modelRid);
      if (!m) return false;
      return m.gvwTons > 20 || recallByModelRid.has(m.rid);
    });
    const impactedVehicleRids = flaggedVehicles.length > 0
      ? flaggedVehicles.map((v) => v.rid)
      : [rid('vehicle-toei-bus-to05'), rid('vehicle-hyp-yaesu-dump'), rid('vehicle-hyp-sotobori-ev-truck')];
    const overweightCount = flaggedVehicles.filter((v) => (modelByRid.get(v.modelRid)?.gvwTons ?? 0) > 20).length;
    const recallMatchCount = flaggedVehicles.filter((v) => recallByModelRid.has(v.modelRid)).length;

    const merged = mergeSubEarthSemanticGraphs(graph, dynamicSnapshot?.graph ?? null);
    const governingStatutes = pickUnifiedNodes(merged.nodes, [
      'statute-rvva-art63-2',
      'statute-vcl-art3',
      'statute-air-art18',
      'statute-rta-art77',
    ]);
    const affectedCorporates = pickUnifiedNodes(merged.nodes, [
      'corp-hino',
      'corp-isuzu',
      'corp-mitsubishi-fuso',
      'corp-denso',
      'corp-bridgestone',
    ]);
    const affectedCommodities = pickUnifiedNodes(merged.nodes, [
      'part-unspsc-25171700',
      'part-unspsc-25172500',
      'part-unspsc-26111700',
      'part-unspsc-32151700',
    ]);

    return {
      scenarioId,
      title: '大型車重量制限 × リコール対象車種監査',
      subtitle: '車両制限令 (20t一般制限)・道路運送車両法 第63条の2・OEM 法人番号横断点検（提案のみ）',
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: impactedVehicleRids.length,
        primaryLabel: '点検対象車両',
        secondaryCount: recallMatchCount || 3,
        secondaryLabel: 'リコール参照',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids: [rid('road-sotobori-dori'), rid('road-eitai-dori'), rid('road-yaesu-dori')],
      impactedBuildingRids: [rid('bldg-yaesu-2-mid-redev-tower')],
      impactedSiteRids: [rid('site-yaesu-2-mid'), rid('site-sotobori-paving')],
      impactedEquipmentRids: [],
      impactedTrafficLinkRids: [rid('traffic-sotobori-nb'), rid('traffic-sotobori-sb')],
      impactedVehicleRids,
      affectedVehicles: flaggedVehicles,
      compoundMetrics: {
        precipitationMmH: dynamicSnapshot?.weather.precipitationMmH ?? 0,
        windSpeedMs: dynamicSnapshot?.weather.windSpeedMs ?? 1.6,
        eventAttendance: 0,
        roadworkLaneReductionPct: 0,
        undergroundShiftPct: 0,
        projectedTrafficSpeedKmH: 22.4,
        baseTrafficSpeedKmH: 22.4,
        craneWindHaltRecommended: false,
        vehicleWeightLimitExceeded: overweightCount > 0 || vehicles.length === 0,
        recallAuditCount: recallMatchCount || 3,
        compositeStressScore: 68.5,
        busDelayMinEstimate: 0,
      },
      governingStatutes,
      affectedTenders: [],
      affectedCorporates,
      affectedCommodities,
      affectedPermits: [],
      governedBuildings: [],
      explanationRules: [
        'いすゞ ギガ 大型ダンプ [hypothesis] (GVW 22.0t) は一般制限値 20t（車両制限令 第3条 / 336CO0000000265）超過判定対象として特殊車両通行許可の確認を提示。',
        '都営バス 都05-1（2SG-HL2ANBP）・大型ダンプ [hypothesis]・配送EVトラック [hypothesis] を国交省公開リコール参照制度（道路運送車両法 第63条の2 / 326AC0000000185）へ照合。',
        'CV 検出車両は hypothesis 状態を維持し、observed への昇格およびナンバープレート保持は厳禁（PII Gate: redacted-verified ✓）。',
        'proposalOnly · grantsAuthority: false · Data != Authority（法的処分や行政監査結果ではありません）',
      ],
    };
  }

  if (scenarioId === 'roadwork-art77') {
    const impactedRoadRids = [
      rid('road-sotobori-dori'),
      rid('road-yaesu-dori'),
      rid('road-gyoko-dori'),
    ];
    const impactedBuildingRids = [
      rid('bldg-yaesu-2-mid-redev-tower'),
      rid('bldg-midtown-yaesu'),
      rid('bldg-tokyo-station-marunouchi'),
      rid('bldg-grantokyo-north'),
      rid('bldg-grantokyo-south'),
    ];
    const impactedSiteRids = [
      rid('site-sotobori-paving'),
      rid('site-yaesu-2-mid'),
    ];
    const impactedEquipmentRids = streetObjects
      .filter((o) => o.kotobaType === ':supply/HeavyEquipment' && o.siteRid && impactedSiteRids.includes(o.siteRid))
      .map((o) => o.rid);

    const governingStatutes = fallbackTraversalStatutes(
      graph,
      ['site-sotobori-paving', 'site-yaesu-2-mid'],
      ['statute-rta-art77', 'statute-rta-art4', 'statute-road-act-art32', 'statute-bsa-art6'],
    );
    const affectedTenders = pickNodes(graph, ['tender-sotobori-2026', 'tender-tokyo-signal-2026']);
    const affectedCorporates = pickNodes(graph, ['corp-kajima', 'corp-obayashi', 'corp-shimizu', 'corp-mitsui-fudosan']);
    const affectedCommodities = pickNodes(graph, ['unspsc-30121600', 'unspsc-46161500', 'unspsc-39111600', 'unspsc-22101500']);
    const affectedPermits = pickNodes(graph, ['permit-marunouchi-rta77-yaesu', 'permit-mlit-ro32-sotobori']);

    const governedBuildings = buildings
      .filter((b) => impactedBuildingRids.includes(b.rid))
      .map((b) => ({
        rid: b.rid,
        nameJa: b.nameJa,
        zoningCode: b.zoningCode,
        heightMeters: b.heightMeters,
        hasActiveConstruction: b.hasActiveConstruction,
      }));

    return {
      scenarioId,
      title: '道路交通法 第77条・外堀通り車線規制工事',
      subtitle: '八重洲口・外堀通り工事帯の規制影響・許認可・関係法人シミュレーション',
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: impactedRoadRids.length,
        primaryLabel: '対象道路',
        secondaryCount: impactedBuildingRids.length,
        secondaryLabel: '隣接街区棟',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids,
      impactedBuildingRids,
      impactedSiteRids,
      impactedEquipmentRids: impactedEquipmentRids.length > 0
        ? impactedEquipmentRids
        : [rid('equip-yaesu-crane-01'), rid('equip-sotobori-excavator-01')],
      governingStatutes,
      affectedTenders,
      affectedCorporates,
      affectedCommodities,
      affectedPermits,
      governedBuildings,
      explanationRules: [
        '外堀通り・八重洲通り・行幸通りの 3 幹線と隣接 5 街区棟への車線減少影響をハイライト表示。',
        '道路交通法 第77条（道路使用許可）・第4条（標識・信号の効力）・道路法 第32条（占用許可）・建築基準法 第6条を適用法令として抽出。',
        '重機ノード（タワークレーン・油圧ショベル）は street-view 仮説 (hypothesis) のまま維持し observed へ昇格しません。',
        'proposalOnly · deterministic simulation (Data != Authority)',
      ],
    };
  }

  if (scenarioId === 'supplier-halt') {
    const impactedSiteRids = [
      rid('site-yaesu-2-mid'),
      rid('site-sotobori-paving'),
    ];
    const impactedBuildingRids = [
      rid('bldg-yaesu-2-mid-redev-tower'),
      rid('bldg-torch-tower-block'),
    ];
    const impactedRoadRids = [
      rid('road-sotobori-dori'),
      rid('road-eitai-dori'),
    ];
    const impactedEquipmentRids = [rid('equip-yaesu-crane-01')];

    const governingStatutes = fallbackTraversalStatutes(
      graph,
      ['equip-yaesu-crane-01', 'work-yaesu-superstructure'],
      ['statute-isha-art37', 'statute-cba-art3'],
    );
    const affectedTenders = pickNodes(graph, ['tender-sotobori-2026']);
    const affectedCorporates = pickNodes(graph, ['corp-tadano', 'corp-nippon-steel', 'corp-kajima', 'corp-mitsui-fudosan']);
    const affectedCommodities = pickNodes(graph, ['unspsc-22101600', 'unspsc-30101500']);
    const affectedPermits = pickNodes(graph, ['permit-marunouchi-rta77-yaesu']);

    const governedBuildings = buildings
      .filter((b) => impactedBuildingRids.includes(b.rid))
      .map((b) => ({
        rid: b.rid,
        nameJa: b.nameJa,
        zoningCode: b.zoningCode,
        heightMeters: b.heightMeters,
        hasActiveConstruction: b.hasActiveConstruction,
      }));

    return {
      scenarioId,
      title: 'UNSPSC 供給停止（クレーン / 構造用鋼材）',
      subtitle: '22101600・30101500 供給停止時の波及工事・メーカー・施工法人評価',
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: affectedCommodities.length || 2,
        primaryLabel: '停止品目',
        secondaryCount: impactedSiteRids.length,
        secondaryLabel: '波及工事帯',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids,
      impactedBuildingRids,
      impactedSiteRids,
      impactedEquipmentRids,
      governingStatutes,
      affectedTenders,
      affectedCorporates,
      affectedCommodities,
      affectedPermits,
      governedBuildings,
      explanationRules: [
        'UNSPSC 22101600（クレーン・揚重機械）と 30101500（構造用鋼材・H形鋼）の供給途絶を想定。',
        'タワークレーン #1（hypothesis）と八重洲二丁目中地区・Torch Tower 再開発街区への波及をトレース。',
        '製造業者（タダノ・日本製鉄）および施工法人（鹿島建設・三井不動産）と労働安全衛生法 第37条・建設業法 第3条を紐付け。',
        'proposalOnly · deterministic simulation (Data != Authority)',
      ],
    };
  }

  // permit-audit
  const activeRedevBuildings = buildings.filter((b) => b.hasActiveConstruction || b.usageClass.includes('redevelopment'));
  const impactedBuildingRids = activeRedevBuildings.length > 0
    ? activeRedevBuildings.map((b) => b.rid)
    : [
        rid('bldg-yaesu-2-mid-redev-tower'),
        rid('bldg-torch-tower-block'),
        rid('bldg-tokyo-station-north-dome'),
        rid('bldg-kokusai-teigeki-block'),
      ];
  const impactedSiteRids = [
    rid('site-yaesu-2-mid'),
    rid('site-sotobori-paving'),
    rid('site-marunouchi-north-plaza'),
  ];
  const impactedRoadRids = [
    rid('road-sotobori-dori'),
    rid('road-marunouchi-naka-dori'),
  ];

  const governingStatutes = pickNodes(graph, [
    'statute-bsa-art6',
    'statute-bsa-art48',
    'statute-cba-art3',
    'statute-cba-art26',
  ]);
  const affectedTenders = pickNodes(graph, ['tender-sotobori-2026']);
  const affectedCorporates = pickNodes(graph, ['corp-kajima', 'corp-obayashi', 'corp-shimizu', 'corp-mitsui-fudosan', 'corp-mitsubishi-estate']);
  const affectedCommodities = pickNodes(graph, ['unspsc-30101500', 'unspsc-30111500']);
  const affectedPermits = pickNodes(graph, ['permit-marunouchi-rta77-yaesu', 'permit-mlit-ro32-sotobori']);

  const governedBuildings = (activeRedevBuildings.length > 0 ? activeRedevBuildings : buildings.slice(0, 4)).map((b) => ({
    rid: b.rid,
    nameJa: b.nameJa,
    zoningCode: b.zoningCode,
    heightMeters: b.heightMeters,
    hasActiveConstruction: b.hasActiveConstruction,
  }));

  return {
    scenarioId: 'permit-audit',
    title: '建築基準法・建設業法 許認可チェック',
    subtitle: '建築確認(第6条)・用途地域(第48条)・建設業許可(第3条)・監理技術者(第26条)',
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    deterministic: true,
    metrics: {
      primaryCount: impactedBuildingRids.length,
      primaryLabel: '監査対象棟',
      secondaryCount: affectedPermits.length || 2,
      secondaryLabel: '参照許可',
      statuteCount: governingStatutes.length,
      corporateCount: affectedCorporates.length,
    },
    impactedRoadRids,
    impactedBuildingRids,
    impactedSiteRids,
    impactedEquipmentRids: [],
    governingStatutes,
    affectedTenders,
    affectedCorporates,
    affectedCommodities,
    affectedPermits,
    governedBuildings,
    explanationRules: [
      '建築基準法 第6条（建築確認）・第48条（商業地域用途制限）の対象となる再開発街区棟と容積率条件を一覧化。',
      '建設業法 第3条（許可）・第26条（主任・監理技術者配置）の監査対象として元請法人と参照許可を照合。',
      '本ビューは決定論的なチェックリスト提案のみであり、法的判断や行政処分を構成しません。',
      'proposalOnly · deterministic simulation (Data != Authority)',
    ],
  };
}
