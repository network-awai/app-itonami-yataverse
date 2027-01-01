#!/usr/bin/env node
// AWAI-5108: Deterministic Phase 6A builder, validator, live e-Gov Law API verifier,
// and CACAO 2-pin /ipfs/<cid> ingest CLI for the Tokyo Station 3-building BIM pilot:
//   1. tokyo-bim-buildings-index          (< 4 KiB gz, L-2 summary + CID pointers only)
//   2. bim-pack-marunouchi-building       (< 64 KiB gz, 9-domain lifecycle + 8-hop graph)
//   3. bim-pack-jp-tower-kitte            (< 64 KiB gz, 9-domain lifecycle + 8-hop graph)
//   4. bim-pack-grantokyo-north-tower     (< 64 KiB gz, 9-domain lifecycle + 8-hop graph)
// Follows VALIDATE_ONLY (default) -> VALIDATE_AND_EXECUTE (--execute).
// Zero .sh/.mjs, zero secrets logged (ADR-0093), commercial-ok-body, B2-backed only, r2Used=false.
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { gzipSync as fflateGzipSync } from 'fflate';
import { loadKey } from '../src/admin.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { rawCid } from '../src/cid.mts';
import { makeClient } from '../src/client.mts';
import { loadConfig } from '../src/config.mts';
import { isValidNtaCorporateNumber } from '../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  BUILDING_BIM_INDEX_SCHEMA,
  BUILDING_BIM_PACK_SCHEMA,
  BUILDING_LIFECYCLE_DOMAINS,
  BUILDING_LIFECYCLE_GRAPH_SCHEMA,
  JP_BUILDING_LIFECYCLE_STATUTES,
  MAX_BUILDINGS_INDEX_GZIP_BYTES,
  MAX_BUILDING_BIM_PACK_GZIP_BYTES,
  PHASE6_MURAKUMO_BIM_PROMPT_SHA256,
  traverseBuildingLifecycleGraph,
  validateBuildingBimPack,
  type AecSupplyChainEntry,
  type BuildingContractRecord,
  type BuildingEquipmentAsset,
  type BuildingEsgCertification,
  type BuildingInsuranceRecord,
  type BuildingLifecycleGraphEdge,
  type BuildingLifecycleGraphNode,
  type BuildingOwnershipValuation,
  type BuildingPhotoResilienceNotes,
  type BuildingPhotoSourceRef,
  type BuildingStoreySlice,
  type BuildingTenantAnchor,
  type BuildingsIndexPayload,
  type BuildingsIndexSummaryEntry,
  type PhotoReconstructedBimElement,
  type PilotBuildingId,
  type PropertyManagementParty,
  type SingleBuildingBimPackPayload,
  type StatutoryInspectionRecord,
} from '../ontology/sub-earth/building-bim-lifecycle-ontology.mts';

const DEFAULT_BASE_URL = 'https://yataverse.com';
const OBSERVED_AT = '2027-01-01T03:25:00.000Z';
const RID_PREFIX = 'ri.ontology.yataverse.sub-earth.';
const rid = (slug: string) => RID_PREFIX + slug;

// Verified Wikidata P3225 + NTA 13-digit check-digit corporate registry (zero invented numbers).
const CORP = {
  mitsubishiEstate: { jcn: '2010001008774', ja: '三菱地所株式会社', en: 'Mitsubishi Estate Co., Ltd.' },
  mitsubishiJishoDesign: { jcn: '4010001081968', ja: '株式会社三菱地所設計', en: 'Mitsubishi Jisho Design Inc.' },
  mitsubishiEstatePm: { jcn: '1010001116669', ja: '株式会社三菱地所プロパティマネジメント', en: 'Mitsubishi Estate Property Management Co., Ltd.' },
  marunouchiHeat: { jcn: '4010001029579', ja: '丸の内熱供給株式会社', en: 'Marunouchi Heat Supply Co., Ltd.' },
  japanPostHoldings: { jcn: '5010001112697', ja: '日本郵政株式会社', en: 'Japan Post Holdings Co., Ltd.' },
  japanPost: { jcn: '1010001112577', ja: '日本郵便株式会社', en: 'Japan Post Co., Ltd.' },
  japanPostRealEstate: { jcn: '4010001190793', ja: '日本郵政不動産株式会社', en: 'Japan Post Real Estate Co., Ltd.' },
  jrEast: { jcn: '9011001029597', ja: '東日本旅客鉄道株式会社', en: 'East Japan Railway Company' },
  jrEastBldg: { jcn: '6010001094217', ja: '株式会社ジェイアール東日本ビルディング', en: 'JR East Building Co., Ltd.' },
  mitsuiFudosan: { jcn: '6010001034957', ja: '三井不動産株式会社', en: 'Mitsui Fudosan Co., Ltd.' },
  mitsuiFudosanBm: { jcn: '4010001129759', ja: '三井不動産ビルマネジメント株式会社', en: 'Mitsui Fudosan Building Management Co., Ltd.' },
  daimaruMatsuzakaya: { jcn: '9010601038982', ja: '株式会社大丸松坂屋百貨店', en: 'Daimaru Matsuzakaya Department Stores Co., Ltd.' },
  nikkenSekkei: { jcn: '9010001006111', ja: '株式会社日建設計', en: 'Nikken Sekkei Ltd.' },
  takenaka: { jcn: '3120001077469', ja: '株式会社竹中工務店', en: 'Takenaka Corporation' },
  taisei: { jcn: '4011101011880', ja: '大成建設株式会社', en: 'Taisei Corporation' },
  kajima: { jcn: '8010401006744', ja: '鹿島建設株式会社', en: 'Kajima Corporation' },
  shimizu: { jcn: '1010401013565', ja: '清水建設株式会社', en: 'Shimizu Corporation' },
  mitsubishiElectric: { jcn: '4010001008772', ja: '三菱電機株式会社', en: 'Mitsubishi Electric Corporation' },
  mitsubishiElectricBldg: { jcn: '5010001030412', ja: '三菱電機ビルソリューションズ株式会社', en: 'Mitsubishi Electric Building Solutions Corporation' },
  hitachi: { jcn: '7010001008844', ja: '株式会社日立製作所', en: 'Hitachi, Ltd.' },
  hitachiBldg: { jcn: '2010001027031', ja: '株式会社日立ビルシステム', en: 'Hitachi Building Systems Co., Ltd.' },
  toshibaElevator: { jcn: '5010701006785', ja: '東芝エレベータ株式会社', en: 'Toshiba Elevator and Building Systems Corporation' },
  daikin: { jcn: '8120001059660', ja: 'ダイキン工業株式会社', en: 'Daikin Industries, Ltd.' },
  mhi: { jcn: '8010401050387', ja: '三菱重工業株式会社', en: 'Mitsubishi Heavy Industries, Ltd.' },
  nohmiBosai: { jcn: '5010001008739', ja: '能美防災株式会社', en: 'Nohmi Bosai Ltd.' },
  hochiki: { jcn: '3010701008973', ja: 'ホーチキ株式会社', en: 'Hochiki Corporation' },
  ebara: { jcn: '1010801001748', ja: '株式会社荏原製作所', en: 'Ebara Corporation' },
  kandenko: { jcn: '9010401006818', ja: '株式会社関電工', en: 'Kandenko Co., Ltd.' },
  takasagoThermal: { jcn: '3010001008749', ja: '高砂熱学工業株式会社', en: 'Takasago Thermal Engineering Co., Ltd.' },
  nipponKanzai: { jcn: '9140001069797', ja: '日本管財株式会社', en: 'Nippon Kanzai Co., Ltd.' },
  tokioMarine: { jcn: '2010001008824', ja: '東京海上日動火災保険株式会社', en: 'Tokio Marine & Nichido Fire Insurance Co., Ltd.' },
  sompoJapan: { jcn: '4011101023372', ja: '損害保険ジャパン株式会社', en: 'Sompo Japan Insurance Inc.' },
  msInsurance: { jcn: '6010001008795', ja: '三井住友海上火災保険株式会社', en: 'Mitsui Sumitomo Insurance Co., Ltd.' },
} as const;

for (const [key, entry] of Object.entries(CORP)) {
  if (!isValidNtaCorporateNumber(entry.jcn)) {
    throw new Error(`invalid-nta-jcn-const: ${key} ${entry.jcn}`);
  }
}

export interface BuiltPhase6Block {
  readonly id: string;
  readonly buildingId?: PilotBuildingId;
  readonly kind: 'buildings-index' | 'building-bim-pack';
  readonly schema: typeof BUILDING_BIM_INDEX_SCHEMA | typeof BUILDING_BIM_PACK_SCHEMA;
  readonly cid: string;
  readonly url: string;
  readonly gzipBytes: Uint8Array;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly entityCount: number;
  readonly linkCount: number;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly license: string;
  readonly sourceProvenance: string;
  readonly payload: BuildingsIndexPayload | SingleBuildingBimPackPayload;
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function round(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

function rectPolygon(
  centerLon: number,
  centerLat: number,
  widthMeters: number,
  depthMeters: number,
  bearingDeg = 17,
): readonly (readonly [number, number])[] {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((centerLat * Math.PI) / 180);
  const rad = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = widthMeters / 2;
  const hd = depthMeters / 2;
  const corners: readonly (readonly [number, number])[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [-hw, -hd],
  ];
  return corners.map(([dx, dy]) => {
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return [round(centerLon + rx / mPerDegLon, 5), round(centerLat + ry / mPerDegLat, 5)] as const;
  });
}

export function deterministicGzipAndCid(rawBytes: Uint8Array): {
  gzipBytes: Uint8Array;
  compressedBytes: number;
  compressedSha256: string;
  rawBytes: number;
  rawSha256: string;
  cid: string;
  url: string;
} {
  const buf = Buffer.from(fflateGzipSync(rawBytes, { level: 9, mtime: 0 }));
  if (buf.length >= 10) {
    buf[4] = 0;
    buf[5] = 0;
    buf[6] = 0;
    buf[7] = 0;
    buf[9] = 3;
  }
  const gzipBytes = new Uint8Array(buf);
  const cid = rawCid(gzipBytes);
  return {
    gzipBytes,
    compressedBytes: gzipBytes.byteLength,
    compressedSha256: sha256Hex(gzipBytes),
    rawBytes: rawBytes.byteLength,
    rawSha256: sha256Hex(rawBytes),
    cid,
    url: '/ipfs/' + cid,
  };
}

// Murakumo Qwen4-35B-A3B drafted falsifiers & photo-hypothesis resilience notes
// (PROMPT_SHA256 = 03501af7002e619262a6da9a82715477e542fb19efcda98594c996a7b2be4b52)
const MURAKUMO_NOTES = {
  'marunouchi-building': {
    falsifiers: {
      basement: [
        'B4F slab edge shows no visible flood-barrier upstand at Marunouchi-district entrance',
        'No visible BCP-rated sump pump or flood-gate hardware at B4F vehicle ramp entry',
      ],
      podium: [
        'Retail 1F-6F facade shows no evidence of post-2000 seismic retrofit bracing at column bases',
        'Podium roof terrace has no visible blast-resistant or impact-rated perimeter barrier',
      ],
      mechanicalTransfer: [
        'No visible transfer-beam fire-rated enclosure at office tower base above retail podium',
        'Transfer level ceiling shows no seismic-damper penetration or isolation joint detail',
      ],
      officeTower: [
        'Tower shaft shows no visible outrigger-brace access panel at upper floors',
        'Exterior wall panel alignment drifts >5mm at 179m height indicating non-structural cladding failure',
      ],
      curtainWallWwr: [
        'Glass panel gaskets show visible degradation at wind-exposed upper floors',
        'No visible water-stop detail at curtain wall slab-edge penetration',
      ],
      coreShafts: [
        'Elevator shaft wall shows no visible fire-rated sealant at floor penetrations',
        'No visible smoke-detector wiring conduit in core shaft wall cavity',
      ],
      rooftop: [
        'Rooftop mechanical room has no visible lightning-protection grounding conductor',
        'No visible helipad or emergency-landing zone marking on roof surface',
      ],
    },
    resilienceNotes: {
      floodBcp: 'B4F lacks visible flood-barrier; Marunouchi district drainage upgrade not confirmed on-site',
      recallInspection: '2002 build predates 2010 recall standard; no visible retrofit certification plate',
      zebRetrofit: 'No visible ZEB-grade LED retrofit or smart-meter at podium retail lighting',
    },
  },
  'jp-tower-kitte': {
    falsifiers: {
      basement: [
        'B4F shows no visible seismic-isolation bearing inspection tag at column base',
        'No visible flood-resistant door seal at B4F utility room entrance',
      ],
      podium: [
        'Preserved post-office facade shows no visible structural reinforcement behind original brick wall',
        'Low-rise heritage section has no visible modern seismic-brace integration at wall junction',
      ],
      mechanicalTransfer: [
        'No visible transfer-slab fire-rating label at tower base above preserved post office',
        'Tower base connection shows no visible base-isolation gap or roller bearing',
      ],
      officeTower: [
        '200m tower shows no visible tuned-mass-damper access hatch at top floor',
        'Exterior panel joint width varies >3mm across floors indicating differential settlement',
      ],
      curtainWallWwr: [
        'Window frame shows visible corrosion at south-facing wind-exposed elevation',
        'No visible silicone sealant renewal at curtain wall perimeter joint',
      ],
      coreShafts: [
        'Core shaft shows no visible fire-door closer at upper-floor access panel',
        'No visible smoke exhaust duct penetration seal at core wall',
      ],
      rooftop: [
        'Rooftop has no visible lightning-strike terminal at highest point',
        'No visible emergency generator exhaust stack clearance from roof edge',
      ],
    },
    resilienceNotes: {
      floodBcp: 'B4F utility area lacks visible flood-gate; Marunouchi flood risk not mitigated on-site',
      recallInspection: '2012 build meets 2010 standard; no visible recall-compliance documentation on-site',
      zebRetrofit: 'Tower lighting shows no visible ZEB retrofit LED upgrade at common areas',
    },
  },
  'grantokyo-north-tower': {
    falsifiers: {
      basement: [
        'B4F shows no visible flood-barrier at Marunouchi station connection tunnel',
        'No visible BCP-rated drainage pump at B4F mechanical room',
      ],
      podium: [
        'Daimaru dept store B1F-13F facade shows no visible post-2007 seismic retrofit at column',
        'Podium roof has no visible blast-resistant barrier at street-facing edge',
      ],
      mechanicalTransfer: [
        'No visible transfer-beam enclosure at office tower base above dept store',
        'Transfer level shows no visible seismic-damper penetration detail',
      ],
      officeTower: [
        '205m tower shows no visible outrigger access panel at mid-height floors',
        'Exterior wall panel shows visible drift misalignment at upper 20 floors',
      ],
      curtainWallWwr: [
        'Glass panel shows visible gasket deterioration at north wind-exposed face',
        'No visible water-stop detail at curtain wall slab-edge penetration',
      ],
      coreShafts: [
        'Elevator shaft wall shows no visible fire-rated sealant at floor slab penetration',
        'No visible smoke-detector conduit in core shaft wall cavity',
      ],
      rooftop: [
        'Rooftop mechanical room has no visible lightning-protection grounding conductor',
        'No visible emergency-landing zone marking on roof surface',
      ],
    },
    resilienceNotes: {
      floodBcp: 'B4F lacks visible flood-barrier at station connection; Marunouchi flood risk unmitigated',
      recallInspection: '2007 build meets 2010 standard; no visible recall-compliance plate on-site',
      zebRetrofit: 'No visible ZEB-grade LED retrofit at dept store common lighting',
    },
  },
} as const;

interface BuildingPilotSeed {
  readonly buildingId: PilotBuildingId;
  readonly phase4BuildingRid: string;
  readonly plateauGmlId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly addressJa: string;
  readonly lat: number;
  readonly lon: number;
  readonly widthM: number;
  readonly depthM: number;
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
  readonly wikiPk: string;
  readonly photoSources: readonly BuildingPhotoSourceRef[];
  readonly bimStoreys: readonly BuildingStoreySlice[];
  readonly equipmentAssets: readonly BuildingEquipmentAsset[];
  readonly aecSupplyChain: readonly AecSupplyChainEntry[];
  readonly ownershipValuation: BuildingOwnershipValuation;
  readonly propertyManagement: readonly PropertyManagementParty[];
  readonly statutoryInspections: readonly StatutoryInspectionRecord[];
  readonly tenantAnchors: readonly BuildingTenantAnchor[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly insurancePolicies: readonly BuildingInsuranceRecord[];
  readonly esgCertifications: readonly BuildingEsgCertification[];
}

function buildPhotoBimElements(seed: BuildingPilotSeed): PhotoReconstructedBimElement[] {
  const m = MURAKUMO_NOTES[seed.buildingId];
  const baseHyp = {
    visibilityTier: 'hypothesis-public' as const,
    epistemicStatus: 'hypothesis' as const,
    observedPromotionForbidden: true,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    verdictProhibited: true as const,
    promptSha256: PHASE6_MURAKUMO_BIM_PROMPT_SHA256,
    sourcePhotoLicenseVerified: true,
    commercialOk: true,
  };
  return [
    {
      elementId: `${seed.buildingId}:envelope-observed`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcBuilding',
      brickClass: 'brick:Building',
      labelJa: `${seed.nameJa} 外形・PLATEAU 基準エンベロープ`,
      labelEn: `${seed.nameEn} PLATEAU observed envelope`,
      summary: `PLATEAU footprint (${seed.widthM}m x ${seed.depthM}m), height ${seed.heightMeters}m, ${seed.floorsAboveGround}F/B${seed.floorsBelowGround}F, GFA ${seed.grossFloorAreaSqm.toLocaleString('en-US')} sqm (${seed.completionYear}).`,
      visibilityTier: 'observed-public',
      epistemicStatus: 'public-record',
      observedPromotionForbidden: false,
      confidence: 1.0,
      falsifiers: [],
      sourcePhotoLicenseVerified: true,
      commercialOk: true,
      metrics: {
        heightMeters: seed.heightMeters,
        floorsAboveGround: seed.floorsAboveGround,
        floorsBelowGround: seed.floorsBelowGround,
        grossFloorAreaSqm: seed.grossFloorAreaSqm,
        completionYear: seed.completionYear,
      },
    },
    {
      elementId: `${seed.buildingId}:slice-basement`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcBuildingStorey',
      brickClass: 'brick:Basement',
      labelJa: '地下階 B4F〜B1F（駐車場・機械室・変電） [hypothesis]',
      labelEn: 'Basement levels B4F-B1F parametric slice [hypothesis]',
      summary: 'Parametric underground volume inferred from public floor counts, subway connection context, and Marunouchi DHC/power topology.',
      confidence: 0.62,
      falsifiers: m.falsifiers.basement,
      ...baseHyp,
    },
    {
      elementId: `${seed.buildingId}:slice-podium`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcBuildingStorey',
      brickClass: 'brick:Floor',
      labelJa: '低層商業ポディウム [hypothesis]',
      labelEn: 'Commercial podium parametric slice [hypothesis]',
      summary: 'Street-level commercial/retail podium inferred from commercial-ok exterior elevation photographs and public floor guides.',
      confidence: 0.78,
      falsifiers: m.falsifiers.podium,
      ...baseHyp,
    },
    {
      elementId: `${seed.buildingId}:slice-mechanical-transfer`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcSlab',
      brickClass: 'brick:Mechanical_Room',
      labelJa: '機械・構造トラス/トランスファー階 [hypothesis]',
      labelEn: 'Mechanical and structural transfer floor [hypothesis]',
      summary: 'Intermediate louver/mechanical floor band inferred from facade rhythm discontinuities and high-rise seismic design standards.',
      confidence: 0.58,
      falsifiers: m.falsifiers.mechanicalTransfer,
      ...baseHyp,
    },
    {
      elementId: `${seed.buildingId}:slice-office-tower`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcBuildingStorey',
      brickClass: 'brick:Office',
      labelJa: '高層オフィス基準階・構造グリッド [hypothesis]',
      labelEn: 'High-rise office tower tier and grid [hypothesis]',
      summary: 'Typical steel/CFT tower floor plate and structural bay spacing estimated from exterior bay module.',
      confidence: 0.72,
      falsifiers: m.falsifiers.officeTower,
      ...baseHyp,
    },
    {
      elementId: `${seed.buildingId}:curtain-wall-wwr`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcCurtainWall',
      brickClass: 'brick:Building_Envelope',
      labelJa: 'カーテンウォール窓面積比（WWR） [hypothesis]',
      labelEn: 'Curtain-wall window-to-wall ratio [hypothesis]',
      summary: 'Estimated glazing ratio and spandrel depth from public exterior elevation proportions.',
      confidence: 0.74,
      falsifiers: m.falsifiers.curtainWallWwr,
      ...baseHyp,
    },
    {
      elementId: `${seed.buildingId}:core-ev-ps-eps`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcSpace',
      brickClass: 'brick:Core',
      labelJa: '中央コア EV・PS・EPS シャフト [hypothesis]',
      labelEn: 'Central core EV/PS/EPS vertical shafts [hypothesis]',
      summary: 'Parametric vertical circulation and MEP riser core footprint inferred from tower slenderness and floor plate depth.',
      confidence: 0.55,
      falsifiers: m.falsifiers.coreShafts,
      ...baseHyp,
    },
    {
      elementId: `${seed.buildingId}:rooftop-mech-helipad`,
      buildingId: seed.buildingId,
      ifcClass: 'IfcRoofEquipment',
      brickClass: 'brick:Rooftop_Unit',
      labelJa: '屋上冷却塔・チラー・PV・緊急救助スペース [hypothesis]',
      labelEn: 'Rooftop cooling tower, chiller, PV, and helipad [hypothesis]',
      summary: 'Rooftop mechanical penthouse, heat-rejection equipment, and aviation/rescue pad markings inferred from skyline geometry.',
      confidence: 0.61,
      falsifiers: m.falsifiers.rooftop,
      ...baseHyp,
    },
  ];
}

function buildStatutoryInspections(buildingId: PilotBuildingId, overdueElevator = false): StatutoryInspectionRecord[] {
  return [
    { inspectionId: `${buildingId}:insp-bsa-bldg`, kind: 'bsa-art12-building', lawId: '325AC0000000201', articleRef: '第12条第1項', labelJa: '特定建築物定期調査（外装・避難・防災）', frequencyLabel: '1年〜3年ごと（特定行政庁指定）', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-bsa-eq`, kind: 'bsa-art12-equipment', lawId: '325AC0000000201', articleRef: '第12条第3項', labelJa: '建築設備定期検査（換気・排煙・非常用照明・給排水）', frequencyLabel: '毎年1回', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-bsa-fire-door`, kind: 'bsa-art12-fire-door', lawId: '325AC0000000201', articleRef: '第12条第3項', labelJa: '防火設備定期検査（防火扉・防火シャッター）', frequencyLabel: '毎年1回', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-bsa-elev`, kind: 'bsa-art12-elevator', lawId: '325AC0000000201', articleRef: '第12条第3項', labelJa: '昇降機定期検査（高速EV・エスカレーター）', frequencyLabel: '毎年1回', statusLabel: overdueElevator ? 'overdue-simulated-check' : 'due-soon', epistemicStatus: overdueElevator ? 'hypothesis' : 'observed' },
    { inspectionId: `${buildingId}:insp-fire-17`, kind: 'fire-act-art17-3-3', lawId: '323AC1000000186', articleRef: '第17条の3の3', labelJa: '消防用設備等点検報告（機器6か月・総合1年）', frequencyLabel: '年2回（報告は年1回/特定用途）', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-elec`, kind: 'electricity-business-act', lawId: '339AC0000000170', articleRef: '第42条', labelJa: '自家用電気工作物 保安規程・年次停電点検', frequencyLabel: '毎月/年次', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-sanitation`, kind: 'building-sanitation-act', lawId: '345AC1000000020', articleRef: '第4条', labelJa: '特定建築物環境衛生管理（空気環境・飲料水・貯水槽）', frequencyLabel: '2か月/年1回', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-energy`, kind: 'energy-conservation-act', lawId: '354AC0000000049', articleRef: '第16条', labelJa: '省エネ法 定期報告書（エネルギー管理）', frequencyLabel: '毎年1回', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${buildingId}:insp-fluorocarbon`, kind: 'fluorocarbon-act', lawId: '413AC1000000064', articleRef: '第16条', labelJa: 'フロン排出抑制法 簡易点検・定期点検', frequencyLabel: '3か月/1〜3年ごと', statusLabel: 'scheduled', epistemicStatus: 'observed' },
  ];
}

function buildBuildingContracts(buildingId: PilotBuildingId): BuildingContractRecord[] {
  return [
    {
      contractId: `${buildingId}:ctr-lease-public-summary`,
      buildingId,
      labelJa: '定期建物賃貸借・普通借家 標準契約枠（公開サマリー）',
      form: 'fixed-term-lease',
      visibilityTier: 'observed-public',
      publicSummaryOnly: true,
      termBandSummary: 'Public disclosure reference: multi-year commercial & office leasing regime under Land and Building Lease Act Art. 38.',
      containsRawContractText: false,
    },
    {
      contractId: `${buildingId}:ctr-master-lease-band`,
      buildingId,
      labelJa: 'マスターリース（パススルー/サブリース）市場標準レンジ [hypothesis]',
      form: 'master-lease-passthrough',
      visibilityTier: 'hypothesis-public',
      publicSummaryOnly: true,
      forceMajeureRentRelief: true,
      termBandSummary: 'Typical Tokyo Grade-A office master-lease/ordinary-lease band: 2-5y ordinary or 5-10y fixed term; force-majeure rent abatement evaluated per building outage.',
      falsifiers: ['Actual executed contract replaces pass-through structure with guaranteed fixed rent or non-abatement clause'],
      containsRawContractText: false,
    },
    {
      contractId: `${buildingId}:ctr-aec-db-ref`,
      buildingId,
      labelJa: '設計施工（DB）/ 一括請負 履歴契約メタデータ [hypothesis]',
      form: 'design-build',
      visibilityTier: 'hypothesis-public',
      publicSummaryOnly: true,
      termBandSummary: 'Public construction delivery archetype referenced to Construction Business Act Art. 19; exact pricing remains confidential.',
      falsifiers: ['Contract record shows separated lump-sum design and CM packages instead of integrated design-build'],
      containsRawContractText: false,
    },
    {
      contractId: `${buildingId}:ctr-fm-sla-band`,
      buildingId,
      labelJa: '総合FM / POG 設備保全 SLA 基準 [hypothesis]',
      form: 'fm-full-maintenance',
      visibilityTier: 'hypothesis-public',
      publicSummaryOnly: true,
      maintenanceSlaHours: 4,
      termBandSummary: 'High-rise office FM/POG SLA reference band (4h critical elevator/power dispatch target; statutory inspection responsibility retained).',
      falsifiers: ['Executed SLA specifies different response window or excludes 24/7 standby coverage'],
      containsRawContractText: false,
    },
    {
      contractId: `${buildingId}:ctr-energy-dhc-ppa`,
      buildingId,
      labelJa: '地域冷暖房（DHC）/ 非化石電力 PPA 供給枠 [hypothesis]',
      form: 'ppa-energy',
      visibilityTier: 'hypothesis-public',
      publicSummaryOnly: true,
      termBandSummary: 'District thermal energy / renewable PPA procurement structure supporting Scope 2 reduction milestones.',
      falsifiers: ['Verified utility meter report indicates standalone on-site boiler/chiller supply without DHC/PPA'],
      containsRawContractText: false,
    },
    {
      contractId: `${buildingId}:ctr-private-e2ee-lease-vault`,
      buildingId,
      labelJa: '個別賃貸借・管理委託契約書（Tier 3 E2EE 参照スロット）',
      form: 'ordinary-lease',
      visibilityTier: 'private-e2ee',
      publicSummaryOnly: true,
      privatePackCid: `snapshot-v2-private-packs:${buildingId}:contracts-v1`,
      dekKeyRef: `kagitaba://building/${buildingId}/contracts/lease-vault-dek`,
      forceMajeureRentRelief: true,
      maintenanceSlaHours: 4,
      termBandSummary: 'Metadata-only E2EE reference slot; encrypted payload and DEK reside strictly off public plane.',
      containsRawContractText: false,
    },
    {
      contractId: `${buildingId}:ctr-private-e2ee-fm-pog`,
      buildingId,
      labelJa: 'POG 昇降機保全・特約条項（Tier 3 E2EE 参照スロット）',
      form: 'pog-maintenance',
      visibilityTier: 'private-e2ee',
      publicSummaryOnly: true,
      privatePackCid: `snapshot-v2-private-packs:${buildingId}:fm-pog-v1`,
      dekKeyRef: `kagitaba://building/${buildingId}/contracts/fm-pog-dek`,
      maintenanceSlaHours: 2,
      termBandSummary: 'Metadata-only E2EE reference slot for specialized elevator/HVAC POG maintenance schedules.',
      containsRawContractText: false,
    },
  ];
}

function buildInsurancePolicies(buildingId: PilotBuildingId, pmlPercent: number): BuildingInsuranceRecord[] {
  return [
    {
      policyId: `${buildingId}:pol-fire-all-risk`,
      buildingId,
      labelJa: '企業財産包括保険（火災・風災・水災）',
      kind: 'fire-all-risk',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.tokioMarine.ja,
      insurerCorporateNumber13: CORP.tokioMarine.jcn,
      excludesUninspectedEquipment: true,
      coversFlood: true,
      coversBusinessInterruption: false,
      hazardNoteJa: '荒川・神田川水系氾濫・都市型内水浸水ハザードと地下受変電設備の浸水対策連動を想定。',
    },
    {
      policyId: `${buildingId}:pol-earthquake-pml`,
      buildingId,
      labelJa: `地震拡張特約（想定 PML ${pmlPercent}% 帯）`,
      kind: 'earthquake-extension',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.sompoJapan.ja,
      insurerCorporateNumber13: CORP.sompoJapan.jcn,
      excludesUninspectedEquipment: false,
      pmlPercent,
      coversFlood: false,
      coversBusinessInterruption: false,
      hazardNoteJa: `首都直下地震475年再現期間に対する構造種別参考 PML 帯 ${pmlPercent}%（仮説モデル）。`,
    },
    {
      policyId: `${buildingId}:pol-facility-liability`,
      buildingId,
      labelJa: '施設所有（管理）者賠償責任保険',
      kind: 'facility-liability',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.msInsurance.ja,
      insurerCorporateNumber13: CORP.msInsurance.jcn,
      excludesUninspectedEquipment: true,
      coversFlood: false,
      coversBusinessInterruption: false,
      hazardNoteJa: '商業アトリウム・地下接続通路・外装剥落リスクに対する対人対物賠償。',
    },
    {
      policyId: `${buildingId}:pol-elevator-liability`,
      buildingId,
      labelJa: '昇降機賠償責任保険（法定検査連動）',
      kind: 'elevator-liability',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.tokioMarine.ja,
      insurerCorporateNumber13: CORP.tokioMarine.jcn,
      excludesUninspectedEquipment: true,
      coversFlood: false,
      coversBusinessInterruption: false,
      hazardNoteJa: '建築基準法第12条定期検査未実施・リコール未対応時は免責判定警告の対象。',
    },
    {
      policyId: `${buildingId}:pol-machinery-breakdown`,
      buildingId,
      labelJa: '機械保険（冷凍機・受変電・非常用発電機）',
      kind: 'machinery-breakdown',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.sompoJapan.ja,
      insurerCorporateNumber13: CORP.sompoJapan.jcn,
      excludesUninspectedEquipment: true,
      coversFlood: false,
      coversBusinessInterruption: false,
      hazardNoteJa: '電気事業法点検・フロン法管理と連動する機械的故障補償枠。',
    },
    {
      policyId: `${buildingId}:pol-car-ear`,
      buildingId,
      labelJa: '建設工事/組立保険（ZEB・大規模改修時 CAR/EAR 枠）',
      kind: 'car-ear-construction',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.msInsurance.ja,
      insurerCorporateNumber13: CORP.msInsurance.jcn,
      excludesUninspectedEquipment: false,
      coversFlood: true,
      coversBusinessInterruption: false,
      hazardNoteJa: '空調・外装・PV 等の改修 CAPEX 工事期間中の偶発損害担保枠。',
    },
    {
      policyId: `${buildingId}:pol-bi`,
      buildingId,
      labelJa: '営業中断・利益保険（BI / 賃料喪失）',
      kind: 'business-interruption',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.tokioMarine.ja,
      insurerCorporateNumber13: CORP.tokioMarine.jcn,
      excludesUninspectedEquipment: true,
      coversFlood: true,
      coversBusinessInterruption: true,
      hazardNoteJa: '地下変電停止・浸水による休業時のテナント賃料喪失・営業中断補償枠。',
    },
    {
      policyId: `${buildingId}:pol-cyber-bems-ot`,
      buildingId,
      labelJa: 'サイバー保険（BEMS / OT 制御・ビル入退室）',
      kind: 'cyber-bems-ot',
      visibilityTier: 'hypothesis-public',
      insurerNameJa: CORP.sompoJapan.ja,
      insurerCorporateNumber13: CORP.sompoJapan.jcn,
      excludesUninspectedEquipment: false,
      coversFlood: false,
      coversBusinessInterruption: true,
      hazardNoteJa: '中央監視・空調制御（BEMS/OT）障害および個人情報保護法対応のサイバーリスク枠。',
    },
  ];
}

function buildPilotSeeds(): BuildingPilotSeed[] {
  return [
    {
      buildingId: 'marunouchi-building',
      phase4BuildingRid: rid('bldg-marubiru'),
      plateauGmlId: 'bldg-13101-marunouchi-bldg',
      nameJa: '丸の内ビルディング（丸ビル）',
      nameEn: 'Marunouchi Building',
      addressJa: '東京都千代田区丸の内2-4-1',
      lat: 35.68115,
      lon: 139.76369,
      widthM: 64,
      depthM: 96,
      heightMeters: 179.0,
      plateauHeightMeters: 179.0,
      floorsAboveGround: 37,
      floorsBelowGround: 4,
      grossFloorAreaSqm: 160000,
      completionYear: 2002,
      structureTypeJa: 'S造・一部SRC造（制振構造）',
      usageClass: 'office-retail',
      zoningCode: '商業地域(1300%)',
      dhcConnected: true,
      frontageRoadRid: rid('road-gyoko-dori'),
      wikiPk: 'marunouchi-building-bim',
      photoSources: [
        {
          photoRefId: 'marubiru-photo-east-commons',
          title: 'Marunouchi Building exterior east elevation (commercial-ok metadata reference)',
          license: 'CC BY-SA 4.0 (metadata reference only; fullTextBytesHeld=0)',
          sourceUrl: 'https://commons.wikimedia.org/wiki/Category:Marunouchi_Building',
          captureYear: 2024,
          elevationSide: 'east',
          sourcePhotoLicenseVerified: true,
          commercialOk: true,
          piiRedacted: true,
        },
      ],
      bimStoreys: [
        { sliceId: 'b4-b1', labelJa: '地下 B4F〜B1F', labelEn: 'B4F-B1F Basement & Parking', floorRange: 'B4F-B1F', floorCount: 4, elevationMinM: -22, elevationMaxM: 0, tierKind: 'underground', estimatedFloorPlateSqm: 5800, curtainWallWwrPct: null, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '1f-6f', labelJa: '商業ポディウム 1F〜6F', labelEn: '1F-6F Commercial Podium', floorRange: '1F-6F', floorCount: 6, elevationMinM: 0, elevationMaxM: 32, tierKind: 'podium-retail', estimatedFloorPlateSqm: 5200, curtainWallWwrPct: 55, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '7f-8f', labelJa: '機械・転換フロア', labelEn: 'Mechanical / Transfer Tier', floorRange: '7F-8F', floorCount: 2, elevationMinM: 32, elevationMaxM: 43, tierKind: 'mechanical-transfer', estimatedFloorPlateSqm: 3400, curtainWallWwrPct: 18, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '9f-36f', labelJa: 'オフィス高層階 9F〜36F', labelEn: '9F-36F Office Tower', floorRange: '9F-36F', floorCount: 28, elevationMinM: 43, elevationMaxM: 168, tierKind: 'office-tower', estimatedFloorPlateSqm: 3500, curtainWallWwrPct: 65, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '37f-rf', labelJa: '最上階・屋上機械室', labelEn: '37F Restaurant & Rooftop Mechanical', floorRange: '37F-RF', floorCount: 1, elevationMinM: 168, elevationMaxM: 179, tierKind: 'rooftop-mech', estimatedFloorPlateSqm: 2600, curtainWallWwrPct: 42, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
      ],
      equipmentAssets: [
        { assetId: 'marubiru-ev-high', buildingId: 'marunouchi-building', labelJa: '高層バンク高速エレベーター群', labelEn: 'High-Rise Express Elevator Bank', category: 'elevator', brickClass: 'brick:Elevator', unspscCode: '24101601', manufacturerNameJa: CORP.mitsubishiElectricBldg.ja, manufacturerCorporateNumber: CORP.mitsubishiElectricBldg.jcn, floorLocation: 'Core 1F-37F', usefulLifeYears: 25, statutoryInspectionKind: 'bsa-art12-elevator', nextInspectionDueIso: '2027-03-31', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'marubiru-dhc-hx', buildingId: 'marunouchi-building', labelJa: '丸の内熱供給（DHC）熱交換・サブステーション', labelEn: 'Marunouchi DHC Heat-Exchange Substation', category: 'dhc-heat', brickClass: 'brick:District_Chilled_Water_System', unspscCode: '40101701', manufacturerNameJa: CORP.marunouchiHeat.ja, manufacturerCorporateNumber: CORP.marunouchiHeat.jcn, floorLocation: 'B3F', usefulLifeYears: 20, statutoryInspectionKind: 'energy-conservation-act', nextInspectionDueIso: '2027-06-30', inspectionOverdue: false, epistemicStatus: 'observed' },
        { assetId: 'marubiru-hvac-chiller', buildingId: 'marunouchi-building', labelJa: '補助冷却塔・空調チラー設備', labelEn: 'Supplemental HVAC Chiller & Cooling Tower', category: 'hvac-chiller', brickClass: 'brick:Chiller', unspscCode: '40101800', manufacturerNameJa: CORP.daikin.ja, manufacturerCorporateNumber: CORP.daikin.jcn, floorLocation: 'RF', usefulLifeYears: 18, statutoryInspectionKind: 'fluorocarbon-act', nextInspectionDueIso: '2027-04-30', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'marubiru-cubicle', buildingId: 'marunouchi-building', labelJa: '特別高圧受変電キュービクル設備', labelEn: 'High-Voltage Cubicle Substation', category: 'cubicle-power', brickClass: 'brick:Electrical_Substation', unspscCode: '39121100', manufacturerNameJa: CORP.mitsubishiElectric.ja, manufacturerCorporateNumber: CORP.mitsubishiElectric.jcn, floorLocation: 'B4F', usefulLifeYears: 25, statutoryInspectionKind: 'electricity-business-act', nextInspectionDueIso: '2027-05-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'marubiru-backup-gen', buildingId: 'marunouchi-building', labelJa: '非常用発電機（BCP 72時間燃料想定）', labelEn: 'Emergency Backup Generator (72h BCP)', category: 'backup-generator', brickClass: 'brick:Emergency_Generator', unspscCode: '26111604', manufacturerNameJa: CORP.mhi.ja, manufacturerCorporateNumber: CORP.mhi.jcn, floorLocation: 'B3F-B4F', usefulLifeYears: 25, backupFuelHours: 72, statutoryInspectionKind: 'fire-act-art17-3-3', nextInspectionDueIso: '2027-06-01', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'marubiru-fire-sprinkler', buildingId: 'marunouchi-building', labelJa: 'スプリンクラー・自動火災報知設備', labelEn: 'Sprinkler & Fire Alarm System', category: 'fire-suppression', brickClass: 'brick:Fire_Safety_System', unspscCode: '46191600', manufacturerNameJa: CORP.nohmiBosai.ja, manufacturerCorporateNumber: CORP.nohmiBosai.jcn, floorLocation: 'All Floors', usefulLifeYears: 20, statutoryInspectionKind: 'fire-act-art17-3-3', nextInspectionDueIso: '2027-04-01', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'marubiru-water-pump', buildingId: 'marunouchi-building', labelJa: '給排水加圧ポンプ・排水 BCP ポンプ', labelEn: 'Domestic Water & Sump Pump Bank', category: 'water-pump', brickClass: 'brick:Water_Pump', unspscCode: '40151500', manufacturerNameJa: CORP.ebara.ja, manufacturerCorporateNumber: CORP.ebara.jcn, floorLocation: 'B4F', usefulLifeYears: 15, statutoryInspectionKind: 'building-sanitation-act', nextInspectionDueIso: '2027-05-01', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'marubiru-mdf-telecom', buildingId: 'marunouchi-building', labelJa: 'MDF・光ファイバー通信盤（冗長系統）', labelEn: 'Redundant MDF & Telecom Frame', category: 'telecom-mdf', brickClass: 'brick:Communication_System', unspscCode: '43222600', manufacturerNameJa: CORP.hitachi.ja, manufacturerCorporateNumber: CORP.hitachi.jcn, floorLocation: 'B2F', usefulLifeYears: 15, statutoryInspectionKind: 'bsa-art12-equipment', nextInspectionDueIso: '2027-09-30', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
      ],
      aecSupplyChain: [
        { entryId: 'marubiru-dev', role: 'developer', organizationNameJa: CORP.mitsubishiEstate.ja, organizationNameEn: CORP.mitsubishiEstate.en, corporateNumber13: CORP.mitsubishiEstate.jcn, milestoneYear: 2002, scopeSummary: '丸の内再構築第1弾として建替開発・運営', epistemicStatus: 'public-record' },
        { entryId: 'marubiru-design', role: 'architect-design', organizationNameJa: CORP.mitsubishiJishoDesign.ja, organizationNameEn: CORP.mitsubishiJishoDesign.en, corporateNumber13: CORP.mitsubishiJishoDesign.jcn, milestoneYear: 2002, scopeSummary: '建築設計・監理', epistemicStatus: 'public-record' },
        { entryId: 'marubiru-gc', role: 'general-contractor', organizationNameJa: CORP.taisei.ja, organizationNameEn: CORP.taisei.en, corporateNumber13: CORP.taisei.jcn, milestoneYear: 2002, scopeSummary: '新築元請施工（大成建設JV代表参照）', epistemicStatus: 'public-record' },
        { entryId: 'marubiru-mep-elec', role: 'renovation-milestone', organizationNameJa: CORP.kandenko.ja, organizationNameEn: CORP.kandenko.en, corporateNumber13: CORP.kandenko.jcn, milestoneYear: 2022, scopeSummary: '20周年低層商業リニューアル・LED/設備更新参照', epistemicStatus: 'public-record' },
      ],
      ownershipValuation: {
        buildingId: 'marunouchi-building',
        ownerKind: 'corporate-nta',
        corporateNumber13: CORP.mitsubishiEstate.jcn,
        ownerDisplayLabel: CORP.mitsubishiEstate.ja,
        containsNaturalPersonPii: false,
        landPriceYenPerSqm: 41200000,
        landPriceRefYear: 2026,
        landPriceBenchmarkLocation: '千代田区丸の内二丁目 公示地価参考ベンチマーク',
        rosenkaYenPerSqm: 32500000,
        pmlPercent: 3.4,
        noiYieldPercent: 3.1,
        valuationBasisStatus: 'hypothesis',
        titleRight: 'ownership',
      },
      propertyManagement: [
        { partyId: 'marubiru-am', role: 'AM', organizationNameJa: CORP.mitsubishiEstate.ja, corporateNumber13: CORP.mitsubishiEstate.jcn, scopeSummary: 'アセットマネジメント・資本計画', epistemicStatus: 'observed' },
        { partyId: 'marubiru-pm', role: 'PM', organizationNameJa: CORP.mitsubishiEstatePm.ja, corporateNumber13: CORP.mitsubishiEstatePm.jcn, scopeSummary: 'プロパティマネジメント・テナント窓口', epistemicStatus: 'observed' },
        { partyId: 'marubiru-bm', role: 'BM', organizationNameJa: CORP.nipponKanzai.ja, corporateNumber13: CORP.nipponKanzai.jcn, scopeSummary: '設備常駐・清掃・警備ビルマネジメント（仮説枠）', epistemicStatus: 'hypothesis' },
        { partyId: 'marubiru-mep-spec', role: 'MEP-specialist', organizationNameJa: CORP.takasagoThermal.ja, corporateNumber13: CORP.takasagoThermal.jcn, scopeSummary: '空調・熱源設備保守（仮説枠）', epistemicStatus: 'hypothesis' },
        { partyId: 'marubiru-elev-maint', role: 'elevator-maintenance', organizationNameJa: CORP.mitsubishiElectricBldg.ja, corporateNumber13: CORP.mitsubishiElectricBldg.jcn, scopeSummary: '昇降機 POG 保守・法定検査（仮説枠）', epistemicStatus: 'hypothesis' },
      ],
      statutoryInspections: buildStatutoryInspections('marunouchi-building', false),
      tenantAnchors: [
        { tenantId: 'marubiru-tenant-mec', nameJa: CORP.mitsubishiEstate.ja, nameEn: CORP.mitsubishiEstate.en, corporateNumber13: CORP.mitsubishiEstate.jcn, jsicCode: '6811', jsicSectorJa: '建物売買業・不動産賃貸業', floorTier: 'Low-Rise / Marunouchi Hub', linkedFlowMeshRids: [rid('flow-mesh-marunouchi')], linkedUndergroundPassageRids: [rid('ug-marunouchi-central'), rid('ug-gyoko-gallery')], epistemicStatus: 'public-record' },
        { tenantId: 'marubiru-tenant-retail', nameJa: '丸ビル商業ゾーン（B1F〜6F・35F〜36F）', nameEn: 'Marunouchi Building Retail Zone', jsicCode: '5611', jsicSectorJa: '百貨店・総合商業施設', floorTier: 'B1F-6F / 35F-36F', linkedFlowMeshRids: [rid('flow-mesh-marunouchi')], linkedUndergroundPassageRids: [rid('ug-marunouchi-central')], epistemicStatus: 'observed' },
      ],
      contracts: buildBuildingContracts('marunouchi-building'),
      insurancePolicies: buildInsurancePolicies('marunouchi-building', 3.4),
      esgCertifications: [
        { certId: 'marubiru-casbee', scheme: 'CASBEE', ratingOrStage: 'Rank S (reference target)', referenceYear: 2026, notes: 'Energy efficiency and Marunouchi DHC low-carbon heat supply context.', epistemicStatus: 'hypothesis' },
        { certId: 'marubiru-dbj', scheme: 'DBJ-Green-Building', ratingOrStage: '5-Star class (benchmark)', referenceYear: 2026, notes: 'BCP redundancy and transit-oriented underground access benchmark.', epistemicStatus: 'hypothesis' },
        { certId: 'marubiru-zeb', scheme: 'ZEB', ratingOrStage: 'ZEB-Oriented retrofit candidate', referenceYear: 2026, notes: '2002 vintage tower evaluated for LED/BEMS/HVAC retrofit.', epistemicStatus: 'hypothesis' },
        { certId: 'marubiru-ghg', scheme: 'GHG-Scope123', ratingOrStage: 'Scope 1/2/3 schema enabled', referenceYear: 2026, notes: 'Scope 1 emergency fuel, Scope 2 DHC/power, Scope 3 tenant/embodied renovation.', epistemicStatus: 'observed' },
      ],
    },
    {
      buildingId: 'jp-tower-kitte',
      phase4BuildingRid: rid('bldg-jp-tower-kitte'),
      plateauGmlId: 'bldg-13101-jp-tower-kitte',
      nameJa: 'JPタワー（KITTE 丸の内）',
      nameEn: 'JP Tower / KITTE Marunouchi',
      addressJa: '東京都千代田区丸の内2-7-2',
      lat: 35.67969,
      lon: 139.76475,
      widthM: 72,
      depthM: 118,
      heightMeters: 200.0,
      plateauHeightMeters: 200.0,
      floorsAboveGround: 38,
      floorsBelowGround: 4,
      grossFloorAreaSqm: 212000,
      completionYear: 2012,
      structureTypeJa: 'S造・一部SRC/RC造（旧郵便局保存＋制振構造）',
      usageClass: 'office-retail',
      zoningCode: '商業地域(1300%)',
      dhcConnected: true,
      frontageRoadRid: rid('road-marunouchi-naka-dori'),
      wikiPk: 'jp-tower-kitte-bim',
      photoSources: [
        {
          photoRefId: 'kitte-photo-north-commons',
          title: 'JP Tower and KITTE preserved post-office facade (commercial-ok metadata reference)',
          license: 'CC BY-SA 4.0 (metadata reference only; fullTextBytesHeld=0)',
          sourceUrl: 'https://commons.wikimedia.org/wiki/Category:JP_Tower',
          captureYear: 2024,
          elevationSide: 'north',
          sourcePhotoLicenseVerified: true,
          commercialOk: true,
          piiRedacted: true,
        },
      ],
      bimStoreys: [
        { sliceId: 'b4-b1', labelJa: '地下 B4F〜B1F（地下連絡・機械室）', labelEn: 'B4F-B1F Underground & MEP', floorRange: 'B4F-B1F', floorCount: 4, elevationMinM: -24, elevationMaxM: 0, tierKind: 'underground', estimatedFloorPlateSqm: 7900, curtainWallWwrPct: null, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '1f-6f', labelJa: 'KITTE 商業・旧東京中央郵便局保存低層部', labelEn: '1F-6F KITTE & Preserved Post Office', floorRange: '1F-6F', floorCount: 6, elevationMinM: 0, elevationMaxM: 34, tierKind: 'podium-retail', estimatedFloorPlateSqm: 6800, curtainWallWwrPct: 48, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '7f-9f', labelJa: '免制振・機械トランスファー階', labelEn: 'Seismic Damping & Mechanical Tier', floorRange: '7F-9F', floorCount: 3, elevationMinM: 34, elevationMaxM: 49, tierKind: 'mechanical-transfer', estimatedFloorPlateSqm: 4300, curtainWallWwrPct: 20, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '10f-37f', labelJa: 'オフィス高層階 10F〜37F', labelEn: '10F-37F Office Tower', floorRange: '10F-37F', floorCount: 28, elevationMinM: 49, elevationMaxM: 188, tierKind: 'office-tower', estimatedFloorPlateSqm: 4100, curtainWallWwrPct: 68, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '38f-rf', labelJa: '最上階・屋上設備', labelEn: '38F & Rooftop Mechanical', floorRange: '38F-RF', floorCount: 1, elevationMinM: 188, elevationMaxM: 200, tierKind: 'rooftop-mech', estimatedFloorPlateSqm: 3100, curtainWallWwrPct: 36, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
      ],
      equipmentAssets: [
        { assetId: 'kitte-ev-main', buildingId: 'jp-tower-kitte', labelJa: '高層・中層高速エレベーター群（点検確認モデル）', labelEn: 'Main High-Rise Elevator Bank', category: 'elevator', brickClass: 'brick:Elevator', unspscCode: '24101601', manufacturerNameJa: CORP.hitachiBldg.ja, manufacturerCorporateNumber: CORP.hitachiBldg.jcn, floorLocation: 'Core 1F-38F', usefulLifeYears: 25, activeRecallNoticeId: 'MLIT-ELEV-CHECK-REF-2026-JP01', statutoryInspectionKind: 'bsa-art12-elevator', nextInspectionDueIso: '2026-12-15', inspectionOverdue: true, epistemicStatus: 'hypothesis' },
        { assetId: 'kitte-dhc-hx', buildingId: 'jp-tower-kitte', labelJa: 'DHC 熱交換サブステーション', labelEn: 'DHC Heat-Exchange Substation', category: 'dhc-heat', brickClass: 'brick:District_Chilled_Water_System', unspscCode: '40101701', manufacturerNameJa: CORP.marunouchiHeat.ja, manufacturerCorporateNumber: CORP.marunouchiHeat.jcn, floorLocation: 'B3F', usefulLifeYears: 20, statutoryInspectionKind: 'energy-conservation-act', nextInspectionDueIso: '2027-07-01', inspectionOverdue: false, epistemicStatus: 'observed' },
        { assetId: 'kitte-hvac-chiller', buildingId: 'jp-tower-kitte', labelJa: '高効率ターボ冷凍機・冷却塔', labelEn: 'High-Efficiency HVAC Chiller', category: 'hvac-chiller', brickClass: 'brick:Chiller', unspscCode: '40101800', manufacturerNameJa: CORP.daikin.ja, manufacturerCorporateNumber: CORP.daikin.jcn, floorLocation: 'RF', usefulLifeYears: 18, statutoryInspectionKind: 'fluorocarbon-act', nextInspectionDueIso: '2027-05-01', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'kitte-cubicle', buildingId: 'jp-tower-kitte', labelJa: '特別高圧受変電キュービクル設備', labelEn: 'High-Voltage Cubicle Substation', category: 'cubicle-power', brickClass: 'brick:Electrical_Substation', unspscCode: '39121100', manufacturerNameJa: CORP.hitachi.ja, manufacturerCorporateNumber: CORP.hitachi.jcn, floorLocation: 'B4F', usefulLifeYears: 25, statutoryInspectionKind: 'electricity-business-act', nextInspectionDueIso: '2027-08-01', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'kitte-backup-gen', buildingId: 'jp-tower-kitte', labelJa: '非常用コジェネ・発電設備（BCP 72h想定）', labelEn: 'Emergency Backup Generator (72h BCP)', category: 'backup-generator', brickClass: 'brick:Emergency_Generator', unspscCode: '26111604', manufacturerNameJa: CORP.mhi.ja, manufacturerCorporateNumber: CORP.mhi.jcn, floorLocation: 'B3F', usefulLifeYears: 25, backupFuelHours: 72, statutoryInspectionKind: 'fire-act-art17-3-3', nextInspectionDueIso: '2027-06-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'kitte-fire-suppression', buildingId: 'jp-tower-kitte', labelJa: 'アトリウム放水銃・スプリンクラー設備', labelEn: 'Atrium Fire Suppression & Sprinklers', category: 'fire-suppression', brickClass: 'brick:Fire_Safety_System', unspscCode: '46191600', manufacturerNameJa: CORP.hochiki.ja, manufacturerCorporateNumber: CORP.hochiki.jcn, floorLocation: 'All Floors', usefulLifeYears: 20, statutoryInspectionKind: 'fire-act-art17-3-3', nextInspectionDueIso: '2027-04-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'kitte-water-pump', buildingId: 'jp-tower-kitte', labelJa: '給水・排水・雨水再利用ポンプ', labelEn: 'Water & Rainwater Recovery Pump Bank', category: 'water-pump', brickClass: 'brick:Water_Pump', unspscCode: '40151500', manufacturerNameJa: CORP.ebara.ja, manufacturerCorporateNumber: CORP.ebara.jcn, floorLocation: 'B4F', usefulLifeYears: 15, statutoryInspectionKind: 'building-sanitation-act', nextInspectionDueIso: '2027-05-20', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'kitte-mdf-telecom', buildingId: 'jp-tower-kitte', labelJa: 'MDF・光通信配線盤', labelEn: 'MDF & Telecom Distribution Frame', category: 'telecom-mdf', brickClass: 'brick:Communication_System', unspscCode: '43222600', manufacturerNameJa: CORP.mitsubishiElectric.ja, manufacturerCorporateNumber: CORP.mitsubishiElectric.jcn, floorLocation: 'B2F', usefulLifeYears: 15, statutoryInspectionKind: 'bsa-art12-equipment', nextInspectionDueIso: '2027-09-01', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
      ],
      aecSupplyChain: [
        { entryId: 'kitte-dev', role: 'developer', organizationNameJa: CORP.japanPostHoldings.ja, organizationNameEn: CORP.japanPostHoldings.en, corporateNumber13: CORP.japanPostHoldings.jcn, milestoneYear: 2012, scopeSummary: '旧東京中央郵便局保存・再開発共同事業', epistemicStatus: 'public-record' },
        { entryId: 'kitte-dev-mec', role: 'developer', organizationNameJa: CORP.mitsubishiEstate.ja, organizationNameEn: CORP.mitsubishiEstate.en, corporateNumber13: CORP.mitsubishiEstate.jcn, milestoneYear: 2012, scopeSummary: '共同開発パートナー・運営参画', epistemicStatus: 'public-record' },
        { entryId: 'kitte-design', role: 'architect-design', organizationNameJa: CORP.mitsubishiJishoDesign.ja, organizationNameEn: CORP.mitsubishiJishoDesign.en, corporateNumber13: CORP.mitsubishiJishoDesign.jcn, milestoneYear: 2012, scopeSummary: '設計・保存再生監理', epistemicStatus: 'public-record' },
        { entryId: 'kitte-gc', role: 'general-contractor', organizationNameJa: CORP.takenaka.ja, organizationNameEn: CORP.takenaka.en, corporateNumber13: CORP.takenaka.jcn, milestoneYear: 2012, scopeSummary: '新築・保存再生施工（竹中工務店）', epistemicStatus: 'public-record' },
      ],
      ownershipValuation: {
        buildingId: 'jp-tower-kitte',
        ownerKind: 'corporate-nta',
        corporateNumber13: CORP.japanPostHoldings.jcn,
        ownerDisplayLabel: '日本郵政グループ・三菱地所 共同保有（法人共有参考）',
        coOwners: [
          { corporateNumber13: CORP.japanPost.jcn, nameJa: CORP.japanPost.ja, roleLabel: '旧郵便局敷地・郵便施設' },
          { corporateNumber13: CORP.japanPostRealEstate.jcn, nameJa: CORP.japanPostRealEstate.ja, roleLabel: '不動産事業運営' },
          { corporateNumber13: CORP.mitsubishiEstate.jcn, nameJa: CORP.mitsubishiEstate.ja, roleLabel: '共同保有・運営' },
        ],
        containsNaturalPersonPii: false,
        landPriceYenPerSqm: 40500000,
        landPriceRefYear: 2026,
        landPriceBenchmarkLocation: '千代田区丸の内二丁目（東京駅南西側）公示地価参考ベンチマーク',
        rosenkaYenPerSqm: 31800000,
        pmlPercent: 2.9,
        noiYieldPercent: 3.0,
        valuationBasisStatus: 'hypothesis',
        titleRight: 'co-ownership',
      },
      propertyManagement: [
        { partyId: 'kitte-am', role: 'AM', organizationNameJa: CORP.japanPostRealEstate.ja, corporateNumber13: CORP.japanPostRealEstate.jcn, scopeSummary: 'アセットマネジメント', epistemicStatus: 'observed' },
        { partyId: 'kitte-pm', role: 'PM', organizationNameJa: CORP.mitsubishiEstatePm.ja, corporateNumber13: CORP.mitsubishiEstatePm.jcn, scopeSummary: '商業・オフィス PM 運営', epistemicStatus: 'observed' },
        { partyId: 'kitte-bm', role: 'BM', organizationNameJa: CORP.nipponKanzai.ja, corporateNumber13: CORP.nipponKanzai.jcn, scopeSummary: 'ビルマネジメント（仮説枠）', epistemicStatus: 'hypothesis' },
        { partyId: 'kitte-mep', role: 'MEP-specialist', organizationNameJa: CORP.takasagoThermal.ja, corporateNumber13: CORP.takasagoThermal.jcn, scopeSummary: '空調熱源保全（仮説枠）', epistemicStatus: 'hypothesis' },
        { partyId: 'kitte-elev', role: 'elevator-maintenance', organizationNameJa: CORP.hitachiBldg.ja, corporateNumber13: CORP.hitachiBldg.jcn, scopeSummary: '昇降機 POG 保守（仮説枠）', epistemicStatus: 'hypothesis' },
      ],
      statutoryInspections: buildStatutoryInspections('jp-tower-kitte', true),
      tenantAnchors: [
        { tenantId: 'kitte-tenant-japan-post', nameJa: CORP.japanPost.ja, nameEn: CORP.japanPost.en, corporateNumber13: CORP.japanPost.jcn, jsicCode: '8611', jsicSectorJa: '郵便業', floorTier: '1F Post Office', linkedFlowMeshRids: [rid('flow-mesh-marunouchi')], linkedUndergroundPassageRids: [rid('ug-marunouchi-central'), rid('ug-gransta-tokyo')], epistemicStatus: 'public-record' },
        { tenantId: 'kitte-tenant-mall', nameJa: 'KITTE 丸の内 商業施設', nameEn: 'KITTE Marunouchi Commercial Facility', jsicCode: '5611', jsicSectorJa: '百貨店・総合商業施設', floorTier: 'B1F-6F Atrium', linkedFlowMeshRids: [rid('flow-mesh-marunouchi')], linkedUndergroundPassageRids: [rid('ug-marunouchi-central'), rid('ug-gransta-tokyo')], epistemicStatus: 'observed' },
      ],
      contracts: buildBuildingContracts('jp-tower-kitte'),
      insurancePolicies: buildInsurancePolicies('jp-tower-kitte', 2.9),
      esgCertifications: [
        { certId: 'kitte-casbee', scheme: 'CASBEE', ratingOrStage: 'Rank S (reference target)', referenceYear: 2026, notes: 'Heritage adaptive reuse combined with high-efficiency curtain wall.', epistemicStatus: 'hypothesis' },
        { certId: 'kitte-dbj', scheme: 'DBJ-Green-Building', ratingOrStage: '5-Star class (benchmark)', referenceYear: 2026, notes: 'Seismic damping and barrier-free museum/commercial atrium benchmark.', epistemicStatus: 'hypothesis' },
        { certId: 'kitte-zeb', scheme: 'ZEB', ratingOrStage: 'BEMS optimization stage', referenceYear: 2026, notes: 'Evaluated for LED common-area upgrades and cooling load shifting.', epistemicStatus: 'hypothesis' },
        { certId: 'kitte-ghg', scheme: 'GHG-Scope123', ratingOrStage: 'Scope 1/2/3 schema enabled', referenceYear: 2026, notes: 'Tracks Scope 2 DHC/power and embodied carbon saved by facade preservation.', epistemicStatus: 'observed' },
      ],
    },
    {
      buildingId: 'grantokyo-north-tower',
      phase4BuildingRid: rid('bldg-grantokyo-north'),
      plateauGmlId: 'bldg-13101-grantokyo-north',
      nameJa: 'グラントウキョウ ノースタワー',
      nameEn: 'GranTokyo North Tower',
      addressJa: '東京都千代田区丸の内1-9-1',
      lat: 35.68168,
      lon: 139.76802,
      widthM: 56,
      depthM: 86,
      heightMeters: 205.0,
      plateauHeightMeters: 204.9,
      floorsAboveGround: 43,
      floorsBelowGround: 4,
      grossFloorAreaSqm: 212000,
      completionYear: 2007,
      structureTypeJa: 'S造・一部SRC造（制振構造）',
      usageClass: 'office-retail',
      zoningCode: '商業地域(1300%)',
      dhcConnected: true,
      frontageRoadRid: rid('road-sotobori-dori'),
      wikiPk: 'grantokyo-north-tower-bim',
      photoSources: [
        {
          photoRefId: 'grantokyo-north-photo-east-commons',
          title: 'GranTokyo North Tower Yaesu elevation (commercial-ok metadata reference)',
          license: 'CC BY-SA 4.0 (metadata reference only; fullTextBytesHeld=0)',
          sourceUrl: 'https://commons.wikimedia.org/wiki/Category:GranTokyo_North_Tower',
          captureYear: 2024,
          elevationSide: 'east',
          sourcePhotoLicenseVerified: true,
          commercialOk: true,
          piiRedacted: true,
        },
      ],
      bimStoreys: [
        { sliceId: 'b4-b1', labelJa: '地下 B4F〜B1F（デパ地下・八重洲接続・機械室）', labelEn: 'B4F-B1F Underground Retail & MEP', floorRange: 'B4F-B1F', floorCount: 4, elevationMinM: -23, elevationMaxM: 0, tierKind: 'underground', estimatedFloorPlateSqm: 6200, curtainWallWwrPct: null, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '1f-13f', labelJa: '大丸東京店 1F〜13F', labelEn: '1F-13F Daimaru Tokyo Department Store', floorRange: '1F-13F', floorCount: 13, elevationMinM: 0, elevationMaxM: 68, tierKind: 'podium-retail', estimatedFloorPlateSqm: 5000, curtainWallWwrPct: 45, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '14f-16f', labelJa: '機械・転換フロア', labelEn: 'Mechanical / Transfer Tier', floorRange: '14F-16F', floorCount: 3, elevationMinM: 68, elevationMaxM: 83, tierKind: 'mechanical-transfer', estimatedFloorPlateSqm: 3900, curtainWallWwrPct: 16, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '17f-42f', labelJa: 'オフィス高層階 17F〜42F', labelEn: '17F-42F Office Tower', floorRange: '17F-42F', floorCount: 26, elevationMinM: 83, elevationMaxM: 196, tierKind: 'office-tower', estimatedFloorPlateSqm: 3800, curtainWallWwrPct: 70, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
        { sliceId: '43f-rf', labelJa: '最上階・屋上設備', labelEn: '43F & Rooftop Mechanical', floorRange: '43F-RF', floorCount: 1, elevationMinM: 196, elevationMaxM: 205, tierKind: 'rooftop-mech', estimatedFloorPlateSqm: 2800, curtainWallWwrPct: 38, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
      ],
      equipmentAssets: [
        { assetId: 'gtn-ev-high', buildingId: 'grantokyo-north-tower', labelJa: 'オフィス高層高速エレベーター群', labelEn: 'Office High-Rise Elevator Bank', category: 'elevator', brickClass: 'brick:Elevator', unspscCode: '24101601', manufacturerNameJa: CORP.toshibaElevator.ja, manufacturerCorporateNumber: CORP.toshibaElevator.jcn, floorLocation: 'Core 1F-43F', usefulLifeYears: 25, statutoryInspectionKind: 'bsa-art12-elevator', nextInspectionDueIso: '2027-04-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-dhc-hx', buildingId: 'grantokyo-north-tower', labelJa: '八重洲口熱供給・熱交換設備', labelEn: 'DHC Heat-Exchange Substation', category: 'dhc-heat', brickClass: 'brick:District_Chilled_Water_System', unspscCode: '40101701', manufacturerNameJa: CORP.marunouchiHeat.ja, manufacturerCorporateNumber: CORP.marunouchiHeat.jcn, floorLocation: 'B3F', usefulLifeYears: 20, statutoryInspectionKind: 'energy-conservation-act', nextInspectionDueIso: '2027-06-30', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-hvac-chiller', buildingId: 'grantokyo-north-tower', labelJa: '百貨店・オフィス空調チラー・冷却塔', labelEn: 'HVAC Chiller & Cooling Tower', category: 'hvac-chiller', brickClass: 'brick:Chiller', unspscCode: '40101800', manufacturerNameJa: CORP.daikin.ja, manufacturerCorporateNumber: CORP.daikin.jcn, floorLocation: 'RF', usefulLifeYears: 18, statutoryInspectionKind: 'fluorocarbon-act', nextInspectionDueIso: '2027-05-10', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-cubicle', buildingId: 'grantokyo-north-tower', labelJa: '特別高圧受変電キュービクル設備', labelEn: 'High-Voltage Cubicle Substation', category: 'cubicle-power', brickClass: 'brick:Electrical_Substation', unspscCode: '39121100', manufacturerNameJa: CORP.mitsubishiElectric.ja, manufacturerCorporateNumber: CORP.mitsubishiElectric.jcn, floorLocation: 'B4F', usefulLifeYears: 25, statutoryInspectionKind: 'electricity-business-act', nextInspectionDueIso: '2027-07-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-backup-gen', buildingId: 'grantokyo-north-tower', labelJa: '非常用発電機（BCP 48時間燃料想定）', labelEn: 'Emergency Backup Generator (48h BCP)', category: 'backup-generator', brickClass: 'brick:Emergency_Generator', unspscCode: '26111604', manufacturerNameJa: CORP.mhi.ja, manufacturerCorporateNumber: CORP.mhi.jcn, floorLocation: 'B3F', usefulLifeYears: 25, backupFuelHours: 48, statutoryInspectionKind: 'fire-act-art17-3-3', nextInspectionDueIso: '2027-06-20', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-fire-suppression', buildingId: 'grantokyo-north-tower', labelJa: '百貨店全階スプリンクラー・防火区画連動設備', labelEn: 'Full-Tower Fire Suppression & Sprinklers', category: 'fire-suppression', brickClass: 'brick:Fire_Safety_System', unspscCode: '46191600', manufacturerNameJa: CORP.nohmiBosai.ja, manufacturerCorporateNumber: CORP.nohmiBosai.jcn, floorLocation: 'All Floors', usefulLifeYears: 20, statutoryInspectionKind: 'fire-act-art17-3-3', nextInspectionDueIso: '2027-04-20', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-water-pump', buildingId: 'grantokyo-north-tower', labelJa: '給排水・湧水排出ポンプ設備', labelEn: 'Domestic Water & Drainage Pump Bank', category: 'water-pump', brickClass: 'brick:Water_Pump', unspscCode: '40151500', manufacturerNameJa: CORP.ebara.ja, manufacturerCorporateNumber: CORP.ebara.jcn, floorLocation: 'B4F', usefulLifeYears: 15, statutoryInspectionKind: 'building-sanitation-act', nextInspectionDueIso: '2027-05-25', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
        { assetId: 'gtn-mdf-telecom', buildingId: 'grantokyo-north-tower', labelJa: 'MDF・通信冗長収容盤', labelEn: 'Redundant MDF & Telecom Frame', category: 'telecom-mdf', brickClass: 'brick:Communication_System', unspscCode: '43222600', manufacturerNameJa: CORP.hitachi.ja, manufacturerCorporateNumber: CORP.hitachi.jcn, floorLocation: 'B2F', usefulLifeYears: 15, statutoryInspectionKind: 'bsa-art12-equipment', nextInspectionDueIso: '2027-09-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
      ],
      aecSupplyChain: [
        { entryId: 'gtn-dev-jr', role: 'developer', organizationNameJa: CORP.jrEast.ja, organizationNameEn: CORP.jrEast.en, corporateNumber13: CORP.jrEast.jcn, milestoneYear: 2007, scopeSummary: '東京ステーションシティ八重洲口開発', epistemicStatus: 'public-record' },
        { entryId: 'gtn-dev-mf', role: 'developer', organizationNameJa: CORP.mitsuiFudosan.ja, organizationNameEn: CORP.mitsuiFudosan.en, corporateNumber13: CORP.mitsuiFudosan.jcn, milestoneYear: 2007, scopeSummary: '共同開発パートナー', epistemicStatus: 'public-record' },
        { entryId: 'gtn-design', role: 'architect-design', organizationNameJa: CORP.nikkenSekkei.ja, organizationNameEn: CORP.nikkenSekkei.en, corporateNumber13: CORP.nikkenSekkei.jcn, milestoneYear: 2007, scopeSummary: '建築設計・監理', epistemicStatus: 'public-record' },
        { entryId: 'gtn-gc-kajima', role: 'general-contractor', organizationNameJa: CORP.kajima.ja, organizationNameEn: CORP.kajima.en, corporateNumber13: CORP.kajima.jcn, milestoneYear: 2007, scopeSummary: '施工参画（鹿島・清水等JV参照）', epistemicStatus: 'public-record' },
        { entryId: 'gtn-gc-shimizu', role: 'general-contractor', organizationNameJa: CORP.shimizu.ja, organizationNameEn: CORP.shimizu.en, corporateNumber13: CORP.shimizu.jcn, milestoneYear: 2007, scopeSummary: '施工参画（清水建設参照）', epistemicStatus: 'public-record' },
      ],
      ownershipValuation: {
        buildingId: 'grantokyo-north-tower',
        ownerKind: 'corporate-nta',
        corporateNumber13: CORP.jrEast.jcn,
        ownerDisplayLabel: '東日本旅客鉄道・三井不動産 共同事業（法人共有参考）',
        coOwners: [
          { corporateNumber13: CORP.jrEast.jcn, nameJa: CORP.jrEast.ja, roleLabel: '駅一体開発主体' },
          { corporateNumber13: CORP.mitsuiFudosan.jcn, nameJa: CORP.mitsuiFudosan.ja, roleLabel: '共同保有・運営' },
        ],
        containsNaturalPersonPii: false,
        landPriceYenPerSqm: 39800000,
        landPriceRefYear: 2026,
        landPriceBenchmarkLocation: '中央区八重洲・千代田区丸の内一丁目 公示地価参考ベンチマーク',
        rosenkaYenPerSqm: 31200000,
        pmlPercent: 3.1,
        noiYieldPercent: 3.2,
        valuationBasisStatus: 'hypothesis',
        titleRight: 'condominium',
      },
      propertyManagement: [
        { partyId: 'gtn-am', role: 'AM', organizationNameJa: CORP.jrEastBldg.ja, corporateNumber13: CORP.jrEastBldg.jcn, scopeSummary: 'アセットマネジメント', epistemicStatus: 'observed' },
        { partyId: 'gtn-pm', role: 'PM', organizationNameJa: CORP.mitsuiFudosanBm.ja, corporateNumber13: CORP.mitsuiFudosanBm.jcn, scopeSummary: 'プロパティマネジメント', epistemicStatus: 'observed' },
        { partyId: 'gtn-bm', role: 'BM', organizationNameJa: CORP.nipponKanzai.ja, corporateNumber13: CORP.nipponKanzai.jcn, scopeSummary: 'ビルマネジメント（仮説枠）', epistemicStatus: 'hypothesis' },
        { partyId: 'gtn-mep', role: 'MEP-specialist', organizationNameJa: CORP.takasagoThermal.ja, corporateNumber13: CORP.takasagoThermal.jcn, scopeSummary: '空調熱源保全（仮説枠）', epistemicStatus: 'hypothesis' },
        { partyId: 'gtn-elev', role: 'elevator-maintenance', organizationNameJa: CORP.toshibaElevator.ja, corporateNumber13: CORP.toshibaElevator.jcn, scopeSummary: '昇降機保守（仮説枠）', epistemicStatus: 'hypothesis' },
      ],
      statutoryInspections: buildStatutoryInspections('grantokyo-north-tower', false),
      tenantAnchors: [
        { tenantId: 'gtn-tenant-daimaru', nameJa: CORP.daimaruMatsuzakaya.ja, nameEn: CORP.daimaruMatsuzakaya.en, corporateNumber13: CORP.daimaruMatsuzakaya.jcn, jsicCode: '5611', jsicSectorJa: '百貨店', floorTier: 'B1F-13F', linkedFlowMeshRids: [rid('flow-mesh-yaesu')], linkedUndergroundPassageRids: [rid('ug-yaechika'), rid('ug-gransta-tokyo')], epistemicStatus: 'public-record' },
        { tenantId: 'gtn-tenant-jr-bldg', nameJa: CORP.jrEastBldg.ja, nameEn: CORP.jrEastBldg.en, corporateNumber13: CORP.jrEastBldg.jcn, jsicCode: '6811', jsicSectorJa: '不動産賃貸・管理業', floorTier: 'Office Tower', linkedFlowMeshRids: [rid('flow-mesh-yaesu')], linkedUndergroundPassageRids: [rid('ug-gransta-tokyo')], epistemicStatus: 'public-record' },
      ],
      contracts: buildBuildingContracts('grantokyo-north-tower'),
      insurancePolicies: buildInsurancePolicies('grantokyo-north-tower', 3.1),
      esgCertifications: [
        { certId: 'gtn-casbee', scheme: 'CASBEE', ratingOrStage: 'Rank S (reference target)', referenceYear: 2026, notes: 'High-efficiency double-skin glazing and Tokyo Station direct transit access.', epistemicStatus: 'hypothesis' },
        { certId: 'gtn-dbj', scheme: 'DBJ-Green-Building', ratingOrStage: '5-Star class (benchmark)', referenceYear: 2026, notes: 'Large retail/office disaster shelter and BCP capacity benchmark.', epistemicStatus: 'hypothesis' },
        { certId: 'gtn-zeb', scheme: 'ZEB', ratingOrStage: 'LED / HVAC retrofit review', referenceYear: 2026, notes: 'Department store common-area lighting and chiller upgrade evaluation.', epistemicStatus: 'hypothesis' },
        { certId: 'gtn-ghg', scheme: 'GHG-Scope123', ratingOrStage: 'Scope 1/2/3 schema enabled', referenceYear: 2026, notes: 'Separates retail floor Scope 2 intensity from high-rise office floors.', epistemicStatus: 'observed' },
      ],
    },
  ];
}

function buildLifecycleGraph(seed: BuildingPilotSeed, bimElements: readonly PhotoReconstructedBimElement[]) {
  const bRid = rid(`bim-bldg-${seed.buildingId}`);
  const nodes: BuildingLifecycleGraphNode[] = [];
  const edges: BuildingLifecycleGraphEdge[] = [];
  let eSeq = 0;
  const addEdge = (fromRid: string, toRid: string, linkType: string, relationKind: string, labelJa: string, epistemicStatus: 'observed' | 'hypothesis' = 'observed') => {
    eSeq += 1;
    edges.push({
      id: `${seed.buildingId}-e${String(eSeq).padStart(3, '0')}`,
      fromRid,
      toRid,
      linkType,
      relationKind,
      labelJa,
      epistemicStatus,
      sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts',
    });
  };

  // Root building node (Domain 1: bim-structure)
  nodes.push({
    rid: bRid,
    domain: 'bim-structure',
    kotobaType: ':bim/Building',
    labelJa: seed.nameJa,
    labelEn: seed.nameEn,
    summary: `${seed.addressJa} / ${seed.floorsAboveGround}F/B${seed.floorsBelowGround}F / ${seed.heightMeters}m / ${seed.completionYear}`,
    visibilityTier: 'observed-public',
    epistemicStatus: 'public-record',
    piiExcluded: true,
    wikiPath: `/objects/tatemono-bim-fudosan/BuildingBim/${seed.wikiPk}`,
    sourceRef: `plateau:${seed.plateauGmlId}`,
  });

  for (const el of bimElements) {
    const elRid = rid(`bim-el-${el.elementId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
    nodes.push({
      rid: elRid,
      domain: 'bim-structure',
      kotobaType: `:bim/${el.ifcClass}`,
      labelJa: el.labelJa,
      labelEn: el.labelEn,
      summary: el.summary,
      visibilityTier: el.visibilityTier,
      epistemicStatus: el.epistemicStatus,
      ...(el.epistemicStatus === 'hypothesis' ? {
        observedPromotionForbidden: true as const,
        proposalOnly: true as const,
        grantsAuthority: false as const,
        dataEqualsAuthority: false as const,
        verdictProhibited: true as const,
        promptSha256: el.promptSha256,
        falsifiers: el.falsifiers,
      } : {}),
      piiExcluded: true,
      sourceRef: el.epistemicStatus === 'hypothesis' ? 'murakumo-qwen4-photo-bim-hypothesis' : `plateau:${seed.plateauGmlId}`,
    });
    addEdge(bRid, elRid, 'building-has-bim-element', 'has-part', 'BIM構成要素', el.epistemicStatus === 'hypothesis' ? 'hypothesis' : 'observed');
  }

  // Domain 2: mep-equipment
  const eqRids: string[] = [];
  for (const eq of seed.equipmentAssets) {
    const eqRid = rid(`setsubi-${eq.assetId}`);
    eqRids.push(eqRid);
    nodes.push({
      rid: eqRid,
      domain: 'mep-equipment',
      kotobaType: ':setsubi/EquipmentAsset',
      labelJa: eq.labelJa,
      labelEn: eq.labelEn,
      summary: `${eq.brickClass} / UNSPSC ${eq.unspscCode} / LCC ${eq.usefulLifeYears}y`,
      visibilityTier: eq.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: eq.epistemicStatus,
      ...(eq.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      unspscCode: eq.unspscCode,
      corporateNumber: eq.manufacturerCorporateNumber,
      sourceRef: 'unspsc-v26+brick-schema',
    });
    addEdge(bRid, eqRid, 'building-hosts-equipment', 'hosts-mep', '設備設置', eq.epistemicStatus);
  }

  // Domain 3: aec-supply-chain
  for (const aec of seed.aecSupplyChain) {
    const aRid = rid(`kenchiku-${aec.entryId}`);
    nodes.push({
      rid: aRid,
      domain: 'aec-supply-chain',
      kotobaType: ':kenchiku/SupplyChainParty',
      labelJa: `${aec.organizationNameJa}（${aec.role}）`,
      labelEn: `${aec.organizationNameEn} (${aec.role})`,
      summary: aec.scopeSummary,
      visibilityTier: 'observed-public',
      epistemicStatus: aec.epistemicStatus,
      piiExcluded: true,
      corporateNumber: aec.corporateNumber13,
      sourceRef: 'nta-jcn+public-aec-record',
    });
    addEdge(bRid, aRid, 'building-delivered-by', aec.role, '設計施工履歴');
  }

  // Domain 4: land-valuation-rights
  const valRid = rid(`tochi-val-${seed.buildingId}`);
  nodes.push({
    rid: valRid,
    domain: 'land-valuation-rights',
    kotobaType: ':tochi/OwnershipValuation',
    labelJa: `${seed.ownershipValuation.ownerDisplayLabel}（公示地価/路線価参照）`,
    labelEn: `${seed.nameEn} Land Valuation & Ownership`,
    summary: `公示地価参考 ${seed.ownershipValuation.landPriceYenPerSqm}円/m2 / 路線価 ${seed.ownershipValuation.rosenkaYenPerSqm}円/m2 / PML ${seed.ownershipValuation.pmlPercent}%`,
    visibilityTier: seed.ownershipValuation.valuationBasisStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
    epistemicStatus: seed.ownershipValuation.valuationBasisStatus,
    ...(seed.ownershipValuation.valuationBasisStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
    piiExcluded: true,
    corporateNumber: seed.ownershipValuation.corporateNumber13,
    sourceRef: 'mlit-land-price+nta-rosenka-ref',
  });
  addEdge(bRid, valRid, 'building-has-valuation', 'land-right', '権利・評価参照', seed.ownershipValuation.valuationBasisStatus);

  // Domain 5: property-management-maintenance
  for (const pm of seed.propertyManagement) {
    const pmRid = rid(`kanri-${pm.partyId}`);
    nodes.push({
      rid: pmRid,
      domain: 'property-management-maintenance',
      kotobaType: ':kanri/ManagementParty',
      labelJa: `${pm.role}: ${pm.organizationNameJa}`,
      labelEn: `${pm.role}: ${pm.partyId}`,
      summary: pm.scopeSummary,
      visibilityTier: pm.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: pm.epistemicStatus,
      ...(pm.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      corporateNumber: pm.corporateNumber13,
      sourceRef: 'nta-jcn+pm-bm-model',
    });
    addEdge(bRid, pmRid, 'building-managed-by', pm.role.toLowerCase(), '管理保全委託', pm.epistemicStatus);
  }
  const inspRidByLaw = new Map<string, string[]>();
  for (const insp of seed.statutoryInspections) {
    const iRid = rid(`hozen-${insp.inspectionId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
    nodes.push({
      rid: iRid,
      domain: 'property-management-maintenance',
      kotobaType: ':hozen/StatutoryInspection',
      labelJa: insp.labelJa,
      labelEn: insp.kind,
      summary: `${insp.articleRef} / ${insp.frequencyLabel}`,
      visibilityTier: insp.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: insp.epistemicStatus,
      ...(insp.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      lawId: insp.lawId,
      articleRef: insp.articleRef,
      wikiPath: '/objects/tatemono-bim-fudosan/StatutoryInspection/statutory-inspection-bsa-art12',
      sourceRef: 'egov:lawlists/1',
    });
    if (eqRids[0]) addEdge(eqRids[0], iRid, 'equipment-requires-inspection', 'statutory-check', '法定点検対象', insp.epistemicStatus);
    const list = inspRidByLaw.get(insp.lawId) ?? [];
    list.push(iRid);
    inspRidByLaw.set(insp.lawId, list);
  }

  // Domain 6: tenant-occupancy
  for (const t of seed.tenantAnchors) {
    const tRid = rid(`tenant-${t.tenantId}`);
    nodes.push({
      rid: tRid,
      domain: 'tenant-occupancy',
      kotobaType: ':tenant/TenantAnchor',
      labelJa: t.nameJa,
      labelEn: t.nameEn,
      summary: `JSIC ${t.jsicCode} (${t.jsicSectorJa}) / ${t.floorTier}`,
      visibilityTier: 'observed-public',
      epistemicStatus: t.epistemicStatus,
      piiExcluded: true,
      corporateNumber: t.corporateNumber13,
      sourceRef: 'jsic+public-tenant-directory',
    });
    addEdge(bRid, tRid, 'building-hosts-tenant', 'occupied-by', '主要テナント');
  }

  // Domain 7: contracts-leases-sla (3 visibility tiers, ZERO raw text)
  const ctrRids: string[] = [];
  for (const ctr of seed.contracts) {
    const cRid = rid(`keiyaku-${ctr.contractId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
    ctrRids.push(cRid);
    const isHyp = ctr.visibilityTier === 'hypothesis-public';
    nodes.push({
      rid: cRid,
      domain: 'contracts-leases-sla',
      kotobaType: ':keiyaku/BuildingContract',
      labelJa: ctr.labelJa,
      labelEn: `${ctr.form} (${ctr.visibilityTier})`,
      summary: ctr.termBandSummary,
      visibilityTier: ctr.visibilityTier,
      epistemicStatus: isHyp ? 'hypothesis' : 'observed',
      ...(isHyp ? { observedPromotionForbidden: true as const, falsifiers: ctr.falsifiers } : {}),
      piiExcluded: true,
      wikiPath: '/objects/tatemono-bim-fudosan/BuildingContract/three-tier-lease-contract-boundary',
      sourceRef: ctr.visibilityTier === 'private-e2ee' ? ctr.dekKeyRef ?? 'kagitaba://unassigned' : 'public-contract-taxonomy',
    });
    addEdge(valRid, cRid, 'valuation-bound-to-contract', ctr.form, '契約枠', isHyp ? 'hypothesis' : 'observed');
  }

  // Domain 8: insurance-hazard-pml
  for (const pol of seed.insurancePolicies) {
    const pRid = rid(`hoken-${pol.policyId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
    nodes.push({
      rid: pRid,
      domain: 'insurance-hazard-pml',
      kotobaType: ':hoken/InsurancePolicy',
      labelJa: pol.labelJa,
      labelEn: pol.kind,
      summary: `${pol.insurerNameJa} / excludesUninspected=${pol.excludesUninspectedEquipment} / flood=${pol.coversFlood} / BI=${pol.coversBusinessInterruption}`,
      visibilityTier: pol.visibilityTier,
      epistemicStatus: 'hypothesis',
      observedPromotionForbidden: true,
      piiExcluded: true,
      corporateNumber: pol.insurerCorporateNumber13,
      wikiPath: '/objects/tatemono-bim-fudosan/BuildingInsurance/property-bi-insurance-pml',
      sourceRef: 'nta-jcn+insurance-model',
    });
    if (ctrRids[0]) addEdge(ctrRids[0], pRid, 'contract-risk-transferred-by', 'insured-by', '保険付保枠', 'hypothesis');
  }

  // Domain 9: esg-statutes (ESG + ALL 19 live-verified e-Gov LawIds)
  for (const esg of seed.esgCertifications) {
    const eRid = rid(`esg-${esg.certId}`);
    nodes.push({
      rid: eRid,
      domain: 'esg-statutes',
      kotobaType: ':esg/Certification',
      labelJa: `${esg.scheme}: ${esg.ratingOrStage}`,
      labelEn: `${esg.scheme} (${esg.referenceYear})`,
      summary: esg.notes,
      visibilityTier: esg.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: esg.epistemicStatus,
      ...(esg.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      sourceRef: 'esg-public-framework',
    });
    addEdge(bRid, eRid, 'building-assessed-by-esg', esg.scheme.toLowerCase(), 'ESG評価', esg.epistemicStatus);
  }
  for (const st of JP_BUILDING_LIFECYCLE_STATUTES) {
    const sRid = rid(`bim-statute-${st.lawId.toLowerCase()}`);
    nodes.push({
      rid: sRid,
      domain: 'esg-statutes',
      kotobaType: ':legal/StatuteArticle',
      labelJa: `${st.shortName}（${st.relevantArticles}）`,
      labelEn: st.lawName,
      summary: `${st.lawNo} / e-Gov LawId ${st.lawId}`,
      visibilityTier: 'observed-public',
      epistemicStatus: 'observed',
      piiExcluded: true,
      lawId: st.lawId,
      lawNumber: st.lawNo,
      articleRef: st.relevantArticles,
      sourceRef: 'https://laws.e-gov.go.jp/api/1/lawlists/1',
    });
    const linkedInsps = inspRidByLaw.get(st.lawId);
    if (linkedInsps && linkedInsps.length > 0) {
      addEdge(linkedInsps[0]!, sRid, 'inspection-grounded-in-statute', 'statutory-basis', '根拠法令');
    } else {
      addEdge(bRid, sRid, 'building-governed-by-statute', 'statutory-basis', '関連法令');
    }
  }

  return {
    schema: BUILDING_LIFECYCLE_GRAPH_SCHEMA,
    buildingId: seed.buildingId,
    nodes,
    edges,
  };
}

export function computeDeterministicPhase6BuildingPacks(): {
  readonly indexBlock: BuiltPhase6Block;
  readonly buildingPacks: readonly BuiltPhase6Block[];
} {
  const seeds = buildPilotSeeds();
  const buildingPacks: BuiltPhase6Block[] = [];
  const indexSummaries: BuildingsIndexSummaryEntry[] = [];

  for (const seed of seeds) {
    const bimElements = buildPhotoBimElements(seed);
    const lifecycleGraph = buildLifecycleGraph(seed, bimElements);
    const footprint = rectPolygon(seed.lon, seed.lat, seed.widthM, seed.depthM, 17);
    const buildingRid = rid(`bim-bldg-${seed.buildingId}`);

    const packPayload: SingleBuildingBimPackPayload = {
      schema: BUILDING_BIM_PACK_SCHEMA,
      buildingId: seed.buildingId,
      buildingRid,
      phase4BuildingRid: seed.phase4BuildingRid,
      plateauGmlId: seed.plateauGmlId,
      nameJa: seed.nameJa,
      nameEn: seed.nameEn,
      addressJa: seed.addressJa,
      lat: seed.lat,
      lon: seed.lon,
      footprint,
      heightMeters: seed.heightMeters,
      plateauHeightMeters: seed.plateauHeightMeters,
      floorsAboveGround: seed.floorsAboveGround,
      floorsBelowGround: seed.floorsBelowGround,
      grossFloorAreaSqm: seed.grossFloorAreaSqm,
      completionYear: seed.completionYear,
      structureTypeJa: seed.structureTypeJa,
      usageClass: seed.usageClass,
      zoningCode: seed.zoningCode,
      dhcConnected: seed.dhcConnected,
      frontageRoadRid: seed.frontageRoadRid,
      observedAt: OBSERVED_AT,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      containsNaturalPersonPii: false,
      containsRawContractText: false,
      publicSummaryOnly: true,
      r2Used: false,
      b2BackedOnly: true,
      photoSources: seed.photoSources,
      bimStoreys: seed.bimStoreys,
      bimElements,
      photoHypothesisResilienceNotes: {
        ...MURAKUMO_NOTES[seed.buildingId].resilienceNotes,
        epistemicStatus: 'hypothesis',
        observedPromotionForbidden: true,
        promptSha256: PHASE6_MURAKUMO_BIM_PROMPT_SHA256,
      },
      equipmentAssets: seed.equipmentAssets,
      aecSupplyChain: seed.aecSupplyChain,
      ownershipValuation: seed.ownershipValuation,
      propertyManagement: seed.propertyManagement,
      statutoryInspections: seed.statutoryInspections,
      tenantAnchors: seed.tenantAnchors,
      contracts: seed.contracts,
      insurancePolicies: seed.insurancePolicies,
      esgCertifications: seed.esgCertifications,
      statutes: JP_BUILDING_LIFECYCLE_STATUTES,
      lifecycleGraph,
    };

    validateBuildingBimPack(packPayload);

    // Self-check 8-hop reachability across ALL 9 domains & ALL 19 e-Gov statutes.
    const tr = traverseBuildingLifecycleGraph(lifecycleGraph, buildingRid, 8);
    if (!tr) throw new Error(`missing-lifecycle-root: ${seed.buildingId}`);
    for (const d of BUILDING_LIFECYCLE_DOMAINS) {
      if (!tr.domainsReached.includes(d)) {
        throw new Error(`lifecycle-connectivity-failed (${seed.buildingId}): missing domain ${d}`);
      }
    }
    const reachedLaws = new Set(tr.governingStatutes.map((s) => s.lawId));
    for (const req of JP_BUILDING_LIFECYCLE_STATUTES) {
      if (!reachedLaws.has(req.lawId)) {
        throw new Error(`lifecycle-statute-unreachable (${seed.buildingId}): ${req.lawId}`);
      }
    }

    const raw = new TextEncoder().encode(JSON.stringify(packPayload));
    const gz = deterministicGzipAndCid(raw);
    if (gz.compressedBytes >= MAX_BUILDING_BIM_PACK_GZIP_BYTES) {
      throw new Error(`building-pack-too-large: ${seed.buildingId} compressedBytes=${gz.compressedBytes}`);
    }

    buildingPacks.push({
      id: `bim-pack-${seed.buildingId}`,
      buildingId: seed.buildingId,
      kind: 'building-bim-pack',
      schema: BUILDING_BIM_PACK_SCHEMA,
      cid: gz.cid,
      url: gz.url,
      gzipBytes: gz.gzipBytes,
      compressedBytes: gz.compressedBytes,
      compressedSha256: gz.compressedSha256,
      rawBytes: gz.rawBytes,
      rawSha256: gz.rawSha256,
      entityCount: lifecycleGraph.nodes.length,
      linkCount: lifecycleGraph.edges.length,
      nodeCount: lifecycleGraph.nodes.length,
      edgeCount: lifecycleGraph.edges.length,
      license: 'Public Official Metadata (MLIT PLATEAU / e-Gov Law / NTA JCN / UNSPSC v26 / Brick / IFC 4.3; commercialOk, piiExcluded=true)',
      sourceProvenance: `${seed.nameEn} 9-domain building lifecycle pack (Murakumo promptSha256=${PHASE6_MURAKUMO_BIM_PROMPT_SHA256})`,
      payload: packPayload,
    });

    indexSummaries.push({
      buildingId: seed.buildingId,
      buildingRid,
      phase4BuildingRid: seed.phase4BuildingRid,
      plateauGmlId: seed.plateauGmlId,
      nameJa: seed.nameJa,
      nameEn: seed.nameEn,
      addressJa: seed.addressJa,
      lat: seed.lat,
      lon: seed.lon,
      footprint,
      heightMeters: seed.heightMeters,
      floorsAboveGround: seed.floorsAboveGround,
      floorsBelowGround: seed.floorsBelowGround,
      grossFloorAreaSqm: seed.grossFloorAreaSqm,
      completionYear: seed.completionYear,
      zoningCode: seed.zoningCode,
      landPriceYenPerSqm: seed.ownershipValuation.landPriceYenPerSqm ?? 0,
      rosenkaYenPerSqm: seed.ownershipValuation.rosenkaYenPerSqm ?? 0,
      pmlPercent: seed.ownershipValuation.pmlPercent ?? 0,
      packCid: gz.cid,
      packUrl: gz.url,
      packCompressedBytes: gz.compressedBytes,
    });
  }

  const indexPayload: BuildingsIndexPayload = {
    schema: BUILDING_BIM_INDEX_SCHEMA,
    region: 'tokyo-station-marunouchi',
    observedAt: OBSERVED_AT,
    scaleGate: 'L-2-summary-only',
    embedsFullBim: false,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    containsNaturalPersonPii: false,
    containsRawContractText: false,
    r2Used: false,
    b2BackedOnly: true,
    buildings: indexSummaries,
  };

  const indexRaw = new TextEncoder().encode(JSON.stringify(indexPayload));
  const indexGz = deterministicGzipAndCid(indexRaw);
  if (indexGz.compressedBytes >= MAX_BUILDINGS_INDEX_GZIP_BYTES) {
    throw new Error(`buildings-index-too-large: compressedBytes=${indexGz.compressedBytes} >= ${MAX_BUILDINGS_INDEX_GZIP_BYTES}`);
  }

  const indexBlock: BuiltPhase6Block = {
    id: 'tokyo-bim-buildings-index',
    kind: 'buildings-index',
    schema: BUILDING_BIM_INDEX_SCHEMA,
    cid: indexGz.cid,
    url: indexGz.url,
    gzipBytes: indexGz.gzipBytes,
    compressedBytes: indexGz.compressedBytes,
    compressedSha256: indexGz.compressedSha256,
    rawBytes: indexGz.rawBytes,
    rawSha256: indexGz.rawSha256,
    entityCount: indexSummaries.length,
    linkCount: indexSummaries.length,
    nodeCount: indexSummaries.length,
    edgeCount: indexSummaries.length,
    license: 'Public Official Metadata (MLIT PLATEAU / Land Price Ref; commercialOk, piiExcluded=true)',
    sourceProvenance: 'Compact L-2 summary index pointing to 3 lazy single-building /ipfs/<cid> BIM lifecycle packs',
    payload: indexPayload,
  };

  return { indexBlock, buildingPacks };
}

async function probeEgovStatutes() {
  const res = await fetch('https://laws.e-gov.go.jp/api/1/lawlists/1', {
    method: 'GET',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200) {
    return { ok: false, status: res.status, matched: [] };
  }
  const xml = await res.text();
  const re = /<LawNameListInfo>\s*<LawId>([^<]+)<\/LawId>\s*<LawName>([^<]+)<\/LawName>\s*<LawNo>([^<]+)<\/LawNo>/g;
  const found = new Map<string, { lawId: string; lawNo: string }>();
  for (const m of xml.matchAll(re)) {
    found.set(m[2]!, { lawId: m[1]!, lawNo: m[3]! });
  }
  const matched = JP_BUILDING_LIFECYCLE_STATUTES.map((st) => {
    const entry = found.get(st.lawName);
    return {
      lawName: st.lawName,
      expectedLawId: st.lawId,
      actualLawId: entry?.lawId ?? null,
      actualLawNo: entry?.lawNo ?? null,
      ok: entry?.lawId === st.lawId && entry?.lawNo === st.lawNo,
    };
  });
  return { ok: matched.every((x) => x.ok), count: matched.length, status: res.status, matched };
}

async function verifyLiveBlock(
  entry: { readonly id: string; readonly url: string; readonly compressedBytes: number; readonly compressedSha256: string; readonly rawBytes: number; readonly rawSha256: string },
  baseUrl = DEFAULT_BASE_URL,
) {
  const fullUrl = new URL(entry.url, baseUrl).toString();
  const res = await fetch(fullUrl, {
    method: 'GET',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) {
    throw new Error(`verify-live-http-failed: ${entry.id} status=${res.status}`);
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  if (!cacheControl.includes('immutable')) {
    throw new Error(`verify-live-cache-control-missing-immutable: ${entry.id} ${cacheControl}`);
  }
  const contentLengthHeader = res.headers.get('content-length');
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength !== entry.compressedBytes) {
    throw new Error(`verify-live-length-mismatch: ${entry.id} expected=${entry.compressedBytes} got=${body.byteLength}`);
  }
  if (contentLengthHeader !== null && Number(contentLengthHeader) !== entry.compressedBytes) {
    throw new Error(`verify-live-header-length-mismatch: ${entry.id} expected=${entry.compressedBytes} got=${contentLengthHeader}`);
  }
  if (sha256Hex(body) !== entry.compressedSha256) {
    throw new Error(`verify-live-compressed-sha-mismatch: ${entry.id}`);
  }
  const gunzipped = new Uint8Array(zlib.gunzipSync(body));
  if (gunzipped.byteLength !== entry.rawBytes || sha256Hex(gunzipped) !== entry.rawSha256) {
    throw new Error(`verify-live-raw-sha-mismatch: ${entry.id}`);
  }
  return {
    id: entry.id,
    url: fullUrl,
    status: res.status,
    cacheControl,
    compressedBytes: body.byteLength,
    rawBytes: gunzipped.byteLength,
    compressedSha256Verified: true,
    rawSha256Verified: true,
    ok: true,
  };
}

function summarizeBlock(block: BuiltPhase6Block) {
  return {
    id: block.id,
    ...(block.buildingId ? { buildingId: block.buildingId } : {}),
    kind: block.kind,
    schema: block.schema,
    cid: block.cid,
    url: block.url,
    compressedBytes: block.compressedBytes,
    compressedSha256: block.compressedSha256,
    rawBytes: block.rawBytes,
    rawSha256: block.rawSha256,
    entityCount: block.entityCount,
    linkCount: block.linkCount,
    nodeCount: block.nodeCount,
    edgeCount: block.edgeCount,
    payloadRetentionMode: 'commercial-ok-body',
    license: block.license,
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    sourceProvenance: block.sourceProvenance,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const verifyLiveOnly = args.includes('--verify-live');
  const probeEgov = args.includes('--probe-egov');

  if (verifyLiveOnly) {
    const { BUILDING_BIM_LIFECYCLE_MANIFEST } = await import('../ontology/sub-earth/building-bim-lifecycle-manifest.mts');
    const results = [];
    results.push(await verifyLiveBlock(BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock, DEFAULT_BASE_URL));
    for (const pack of BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks) {
      results.push(await verifyLiveBlock(pack, DEFAULT_BASE_URL));
    }
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VERIFY_LIVE',
      baseUrl: DEFAULT_BASE_URL,
      verifiedCount: results.length,
      results,
    }, null, 2) + '\n');
    return;
  }

  const { indexBlock, buildingPacks } = computeDeterministicPhase6BuildingPacks();
  const egovAudit = probeEgov ? await probeEgovStatutes() : null;

  if (!execute) {
    process.stdout.write(JSON.stringify({
      ok: egovAudit ? egovAudit.ok : true,
      mode: 'VALIDATE_ONLY',
      pinned: false,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      ...(egovAudit ? { egovAudit } : {}),
      indexBlock: summarizeBlock(indexBlock),
      buildingPacks: buildingPacks.map(summarizeBlock),
    }, null, 2) + '\n');
    return;
  }

  if (probeEgov && egovAudit && !egovAudit.ok) {
    throw new Error('egov-audit-failed: aborting execute');
  }

  const cfg = loadConfig(process.env);
  const cacaoKey = loadKey(process.env);
  if (!cacaoKey) {
    throw new Error('admin-key-missing: ~/.config/yataverse/admin.key is required for CACAO pinning (ADR-0093)');
  }
  const authorize = makeAuthorizer(cfg, { cacaoKey });
  const client = makeClient(cfg, { authorize });

  const pinnedBlocks = [];
  for (const block of [indexBlock, ...buildingPacks]) {
    const res = await client.putBytes(block.gzipBytes, { codec: 'raw' });
    if (res.cid !== block.cid) {
      throw new Error(`pin-cid-mismatch: ${block.id} expected=${block.cid} got=${res.cid}`);
    }
    const readback = await verifyLiveBlock(block, DEFAULT_BASE_URL);
    pinnedBlocks.push({
      ...summarizeBlock(block),
      uploaded: true,
      receiptCid: res.receiptCid ?? null,
      receiptVerified: Boolean(res.receiptVerified),
      readback,
    });
  }

  process.stdout.write(JSON.stringify({
    ok: true,
    mode: 'VALIDATE_AND_EXECUTE',
    pinned: true,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    ...(egovAudit ? { egovAudit } : {}),
    indexBlock: pinnedBlocks[0],
    buildingPacks: pinnedBlocks.slice(1),
  }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }) + '\n');
    process.exit(1);
  });
}
