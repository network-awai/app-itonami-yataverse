#!/usr/bin/env node
// AWAI-5133: Deterministic Phase 7A builder, validator, live GLEIF LEI verifier,
// and CACAO 2-pin /ipfs/<cid> ingest CLI for the Worldwide 6-City + 195-Country BIM Twin:
//   1. global-regions-manifest       (< 4 KiB gz, 6 flagship cities + 195-country bridge pointers; zero BIM payloads)
//   2. global-195-countries-bridge   (< 16 KiB gz, 195 UN member/observer states + ISO 19650 / IFC 4.3 / LEI / Overture H3)
//   3. region-pack-us-nyc-midtown    (< 64 KiB gz, 3 NYC buildings full 9-domain lifecycle + 8-hop graphs + weather baseline)
//   4. region-pack-gb-london-city    (< 64 KiB gz, 3 London buildings full 9-domain lifecycle + 8-hop graphs + weather baseline)
//   5. region-pack-fr-paris-ladefense(< 64 KiB gz, 3 Paris buildings full 9-domain lifecycle + 8-hop graphs + weather baseline)
//   6. region-pack-sg-singapore-marina(< 64 KiB gz, 3 Singapore buildings full 9-domain lifecycle + 8-hop graphs + weather baseline)
//   7. region-pack-au-sydney-cbd     (< 64 KiB gz, 3 Sydney buildings full 9-domain lifecycle + 8-hop graphs + weather baseline)
// Note: jp-tokyo-marunouchi reuses Phase 6A BUILDING_BIM_LIFECYCLE_MANIFEST with ZERO duplication.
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
import { BUILDING_BIM_LIFECYCLE_MANIFEST } from '../ontology/sub-earth/building-bim-lifecycle-manifest.mts';
import {
  BUILDING_LIFECYCLE_DOMAINS,
  type BuildingContractRecord,
  type BuildingLifecycleGraphEdge,
  type BuildingLifecycleGraphNode,
  type BuildingPhotoSourceRef,
  type BuildingStoreySlice,
  type PhotoReconstructedBimElement,
} from '../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import {
  GLOBAL_195_BRIDGE_SCHEMA,
  GLOBAL_FLAGSHIP_REGIONS,
  GLOBAL_LIFECYCLE_GRAPH_SCHEMA,
  GLOBAL_REGION_PACK_SCHEMA,
  GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA,
  GLOBAL_WEATHER_SCHEMA,
  MAX_GLOBAL_195_BRIDGE_GZIP_BYTES,
  MAX_GLOBAL_REGION_PACK_GZIP_BYTES,
  MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES,
  PHASE7_MURAKUMO_BIM_PROMPT_SHA256,
  buildOpenMeteoCityUrl,
  getGlobalRegionDescriptor,
  validateGlobal195Bridge,
  validateGlobalCorporateIdentifier,
  validateGlobalRegionPack,
  type Global195CountriesBridgePayload,
  type GlobalAecSupplyChainEntry,
  type GlobalBuildingIndexEntry,
  type GlobalBuildingRecord,
  type GlobalBuildingStatuteEntry,
  type GlobalCityWeatherObservation,
  type GlobalCorporateIdentifierRef,
  type GlobalCountryBridgeEntry,
  type GlobalEquipmentAsset,
  type GlobalEsgCertification,
  type GlobalFlagshipRegionId,
  type GlobalInsuranceRecord,
  type GlobalInternationalBuildingId,
  type GlobalInternationalRegionId,
  type GlobalLifecycleGraphPayload,
  type GlobalOwnershipValuation,
  type GlobalPropertyManagementParty,
  type GlobalRegionPackPayload,
  type GlobalRegionsManifestPayload,
  type GlobalRegionsManifestPointerEntry,
  type GlobalStatutoryInspectionRecord,
  type GlobalTenantAnchor,
} from '../ontology/sub-earth/global-building-twin-ontology.mts';

const DEFAULT_BASE_URL = 'https://yataverse.com';
const OBSERVED_AT = '2027-01-01T05:10:00.000Z';
const RID_PREFIX = 'ri.ontology.yataverse.sub-earth.';
const rid = (slug: string) => RID_PREFIX + slug;

// Live-verified ISO 17442 GLEIF LEI + SEC CIK + UK Companies House + FR SIREN (Luhn)
// + SG ACRA UEN + AU ABN (mod-89) + JP NTA JCN corporate registry (ZERO invented IDs).
export const GLOBAL_CORPS: Record<string, GlobalCorporateIdentifierRef> = Object.freeze({
  // US - NYC
  panynj: Object.freeze({ lei: '54930006MR4KZ4W74Z83', legalName: 'The Port Authority of New York and New Jersey', countryIso2: 'US' }),
  esrt: Object.freeze({ lei: '549300VOKY1DUEQSB456', legalName: 'Empire State Realty Trust, Inc.', countryIso2: 'US', secCik: '0001541401' }),
  blackrock: Object.freeze({ lei: '529900VBK42Y5HHRMD23', legalName: 'BlackRock, Inc.', countryIso2: 'US', secCik: '0002012383' }),
  wbd: Object.freeze({ lei: '5493006ZCRFWKF6B1K26', legalName: 'Warner Bros. Discovery, Inc.', countryIso2: 'US' }),
  microsoft: Object.freeze({ lei: 'INR2EJN1ERAN0W5ZP974', legalName: 'Microsoft Corporation', countryIso2: 'US', secCik: '0000789019' }),
  kkr: Object.freeze({ lei: '54930013V5I303TF9571', legalName: 'KKR & Co. Inc.', countryIso2: 'US', secCik: '0001404912' }),
  wellsfargo: Object.freeze({ lei: 'PBLD0EJDB5FWOLXP3B76', legalName: 'Wells Fargo & Company', countryIso2: 'US', secCik: '0000072971' }),
  otis: Object.freeze({ lei: '549300ZLBKR8VSU25153', legalName: 'Otis Worldwide Corporation', countryIso2: 'US', secCik: '0001781335' }),
  carrier: Object.freeze({ lei: '549300JE3W6CWY2NAN77', legalName: 'Carrier Global Corporation', countryIso2: 'US', secCik: '0001783180' }),
  trane: Object.freeze({ lei: '549300BURLR9SLYY2705', legalName: 'Trane Technologies Public Limited Company', countryIso2: 'IE', secCik: '0001466258' }),
  jci: Object.freeze({ lei: '549300XQ6S1GYKGBL205', legalName: 'Johnson Controls International Public Limited Company', countryIso2: 'IE', secCik: '0000833444' }),
  honeywell: Object.freeze({ lei: 'ISRPG12PN4EIEOEMW547', legalName: 'Honeywell International Inc.', countryIso2: 'US', secCik: '0000773840' }),
  cbre: Object.freeze({ lei: '52990016II9MJ2OSWA10', legalName: 'CBRE Group, Inc.', countryIso2: 'US', secCik: '0001138118' }),
  jll: Object.freeze({ lei: '6SYKCME112RT8TQUO411', legalName: 'Jones Lang LaSalle Incorporated', countryIso2: 'US', secCik: '0001037976' }),
  turner: Object.freeze({ lei: '529900TJB7OR8M3GJ361', legalName: 'Turner Construction Company', countryIso2: 'US' }),
  aecom: Object.freeze({ lei: '0EEB8GF0W0NPCIHZX097', legalName: 'AECOM', countryIso2: 'US', secCik: '0000868857' }),
  chubb: Object.freeze({ lei: 'E0JAN6VLUDI1HITHT809', legalName: 'Chubb Limited', countryIso2: 'CH', secCik: '0000896159' }),
  aig: Object.freeze({ lei: 'ODVCVCQG2BP6VHV36M30', legalName: 'American International Group, Inc.', countryIso2: 'US', secCik: '0000005272' }),
  travelers: Object.freeze({ lei: '549300Y650407RU8B149', legalName: 'The Travelers Companies, Inc.', countryIso2: 'US', secCik: '0000086312' }),
  coned: Object.freeze({ lei: '54930033SBW53OO8T749', legalName: 'Consolidated Edison, Inc.', countryIso2: 'US', secCik: '0001047862' }),
  blackstone: Object.freeze({ lei: '5299004LW4QWGZUB8Y96', legalName: 'Blackstone Inc.', countryIso2: 'US', secCik: '0001393818' }),
  // GB - London
  axa: Object.freeze({ lei: 'F5WCUMTUM4RKZ1MAIE39', legalName: 'AXA', countryIso2: 'FR', frSiren: '572093920' }),
  brookfield: Object.freeze({ lei: 'C6J3FGIWG6MBDGTE8F80', legalName: 'Brookfield Corporation', countryIso2: 'CA' }),
  canaryWharfFin: Object.freeze({ lei: '213800O9MO3KVXP3XQ22', legalName: 'Canary Wharf Finance II PLC', countryIso2: 'GB', ukCompaniesHouse: '03929593' }),
  britishLand: Object.freeze({ lei: 'RV5B68J2GV3QGMRPW209', legalName: 'The British Land Company PLC', countryIso2: 'GB', ukCompaniesHouse: '00621920' }),
  landSec: Object.freeze({ lei: '213800V8IAVKS37D6B88', legalName: 'Land Securities Group PLC', countryIso2: 'GB', ukCompaniesHouse: '04369054' }),
  savills: Object.freeze({ lei: '213800WXICGMBWHTA933', legalName: 'Savills PLC', countryIso2: 'GB', ukCompaniesHouse: '02122174' }),
  balfourBeatty: Object.freeze({ lei: 'CT4UIJ3TUKGYYHMENQ17', legalName: 'Balfour Beatty PLC', countryIso2: 'GB', ukCompaniesHouse: '00395826' }),
  aviva: Object.freeze({ lei: 'YF0Y5B0IB8SM0ZFG9G81', legalName: 'Aviva PLC', countryIso2: 'GB', ukCompaniesHouse: '02468686' }),
  hiscox: Object.freeze({ lei: '5493007JXOLJ0QCY2D70', legalName: 'Hiscox Ltd', countryIso2: 'BM' }),
  intactUk: Object.freeze({ lei: '213800ANK59AYB612F23', legalName: 'Intact Insurance UK Limited', countryIso2: 'GB', ukCompaniesHouse: '00093792' }),
  barclays: Object.freeze({ lei: '213800LBQA1Y9L22JB70', legalName: 'Barclays PLC', countryIso2: 'GB', ukCompaniesHouse: '00048839' }),
  hsbc: Object.freeze({ lei: 'MLU0ZO3ML4LN2LL2TL39', legalName: 'HSBC Holdings PLC', countryIso2: 'GB', ukCompaniesHouse: '00617987' }),
  citigroup: Object.freeze({ lei: '6SHGI4ZSSLCXXQSBB395', legalName: 'Citigroup Inc.', countryIso2: 'US', secCik: '0000831001' }),
  kone: Object.freeze({ lei: '2138001CNF45JP5XZK38', legalName: 'KONE Oyj', countryIso2: 'FI' }),
  schindler: Object.freeze({ lei: '5299007DRLI319H7Q933', legalName: 'Schindler Holding AG', countryIso2: 'CH' }),
  siemens: Object.freeze({ lei: 'W38RGI023J3WT1HWRP32', legalName: 'Siemens Aktiengesellschaft', countryIso2: 'DE' }),
  schneider: Object.freeze({ lei: '969500A1YF1XUYYXS284', legalName: 'Schneider Electric SE', countryIso2: 'FR', frSiren: '542048574' }),
  // FR - Paris La Defense
  unibail: Object.freeze({ lei: '969500SHQITWXSIS7N89', legalName: 'Unibail-Rodamco-Westfield SE', countryIso2: 'FR', frSiren: '682024096' }),
  amundi: Object.freeze({ lei: '96950010FL2T1TJKR531', legalName: 'Amundi', countryIso2: 'FR', frSiren: '314222902' }),
  altarea: Object.freeze({ lei: '969500ICGCY1PD6OT783', legalName: 'Altarea', countryIso2: 'FR', frSiren: '335480877' }),
  gecina: Object.freeze({ lei: '9695003E4MMA10IBTR26', legalName: 'Gecina', countryIso2: 'FR', frSiren: '592014476' }),
  vinci: Object.freeze({ lei: '213800WFQ334R8UXUG83', legalName: 'VINCI', countryIso2: 'FR', frSiren: '552037806' }),
  bouygues: Object.freeze({ lei: '969500MOCLNQFNZN0D63', legalName: 'Bouygues', countryIso2: 'FR', frSiren: '572015246' }),
  eiffage: Object.freeze({ lei: '969500OQXKE5WDM9M994', legalName: 'Eiffage', countryIso2: 'FR', frSiren: '709802094' }),
  engie: Object.freeze({ lei: 'LAXUQCHT4FH58LRZDY46', legalName: 'ENGIE', countryIso2: 'FR', frSiren: '542107651' }),
  veolia: Object.freeze({ lei: '969500LENY69X51OOT31', legalName: 'Veolia Environnement', countryIso2: 'FR', frSiren: '403210032' }),
  edf: Object.freeze({ lei: '549300X3UK4GG3FNMO06', legalName: 'Electricite de France', countryIso2: 'FR', frSiren: '552081317' }),
  allianz: Object.freeze({ lei: '529900K9B0N5BT694847', legalName: 'Allianz SE', countryIso2: 'DE' }),
  deloitteFr: Object.freeze({ lei: '969500D2A95RQJP4L912', legalName: 'Deloitte & Associes', countryIso2: 'FR', frSiren: '572028041' }),
  socgen: Object.freeze({ lei: 'O2RNE8IBXP4R0TD8PU41', legalName: 'Societe Generale', countryIso2: 'FR', frSiren: '552120222' }),
  bnpParibas: Object.freeze({ lei: 'R0MUWSFPU8MPRO8K5P83', legalName: 'BNP Paribas', countryIso2: 'FR', frSiren: '662042449' }),
  // SG - Singapore Marina Bay
  capitalandInv: Object.freeze({ lei: '254900AT4UQDU7SNXX49', legalName: 'CapitaLand Investment Limited', countryIso2: 'SG', sgUen: '200308451M' }),
  capitalandReit: Object.freeze({ lei: '54930031292WUTXF0L29', legalName: 'CapitaLand Integrated Commercial Trust', countryIso2: 'SG' }),
  guoline: Object.freeze({ lei: '875500ZFLR5YE39X5F84', legalName: 'Guoline Group Management Company Pte. Ltd.', countryIso2: 'SG', sgUen: '202004223C' }),
  keppel: Object.freeze({ lei: '254900SQ7IPDOY6IDW33', legalName: 'Keppel Ltd.', countryIso2: 'SG', sgUen: '196800351N' }),
  keppelReit: Object.freeze({ lei: '2549001TNPZN41JC8Q37', legalName: 'Keppel REIT MTN Pte. Ltd.', countryIso2: 'SG', sgUen: '200822093D' }),
  hongkongLand: Object.freeze({ lei: '213800XCHYNRPAYGXW28', legalName: 'Hongkong Land Holdings Limited', countryIso2: 'BM' }),
  dbs: Object.freeze({ lei: '5493007FKT78NKPM5V55', legalName: 'DBS Group Holdings Ltd', countryIso2: 'SG', sgUen: '199901152M' }),
  uob: Object.freeze({ lei: 'IO66REGK3RCBAMA8HR66', legalName: 'United Overseas Bank Limited', countryIso2: 'SG', sgUen: '193500026Z' }),
  ocbc: Object.freeze({ lei: '5493007O3QFXCPOGWK22', legalName: 'Oversea-Chinese Banking Corporation Limited', countryIso2: 'SG', sgUen: '193200032W' }),
  stanchart: Object.freeze({ lei: 'U4LOSYZ7YG4W3S5F2G91', legalName: 'Standard Chartered PLC', countryIso2: 'GB', ukCompaniesHouse: '00966425' }),
  greatEastern: Object.freeze({ lei: 'XILNWRPRTWRS0ELWD465', legalName: 'The Great Eastern Life Assurance Company Limited', countryIso2: 'SG', sgUen: '190800011G' }),
  spGroup: Object.freeze({ lei: '2549008C5VU11VLIEP08', legalName: 'Singapore Power Limited', countryIso2: 'SG', sgUen: '199406577N' }),
  cityDev: Object.freeze({ lei: '254900BPLPJS0RJ72373', legalName: 'City Developments Limited', countryIso2: 'SG', sgUen: '196300316Z' }),
  mitsubishiEstate: Object.freeze({ lei: '353800KOFMRGOXSJ5Z65', legalName: 'Mitsubishi Estate Co., Ltd.', countryIso2: 'JP', jpNtaCorporateNumber13: '2010001008774' }),
  daikin: Object.freeze({ lei: '549300Y7FWSTSHMW5Y57', legalName: 'Daikin Industries, Ltd.', countryIso2: 'JP', jpNtaCorporateNumber13: '8120001059660' }),
  // AU - Sydney CBD
  lendlease: Object.freeze({ lei: '549300MQ0F0TIIEK5592', legalName: 'Lendlease Corporation Limited', countryIso2: 'AU', auAbn: '32000226228' }),
  charterHall: Object.freeze({ lei: '254900PJ75X7THUAD153', legalName: 'Charter Hall Limited', countryIso2: 'AU', auAbn: '57113531150' }),
  dexus: Object.freeze({ lei: '5493005UQQH1RQ203J59', legalName: 'Dexus Funds Management Limited', countryIso2: 'AU', auAbn: '24060920783' }),
  mirvac: Object.freeze({ lei: '549300IZVATGO3EBSH35', legalName: 'Mirvac Group Finance Limited', countryIso2: 'AU', auAbn: '92003280699' }),
  gpt: Object.freeze({ lei: '549300N0X6IGFL5O5R09', legalName: 'GPT Management Holdings Limited', countryIso2: 'AU', auAbn: '67113510188' }),
  crownResorts: Object.freeze({ lei: '549300D88XW2GD6R0Y98', legalName: 'Crown Resorts Limited', countryIso2: 'AU', auAbn: '39125709953' }),
  salesforce: Object.freeze({ lei: 'RCGZFPDMRW58VJ54VR07', legalName: 'Salesforce, Inc.', countryIso2: 'US', secCik: '0001108524' }),
  macquarie: Object.freeze({ lei: 'ACMHD8HWFMFUIQQ8Y590', legalName: 'Macquarie Group Limited', countryIso2: 'AU', auAbn: '94122169279' }),
  cba: Object.freeze({ lei: 'MSFSBD3QN1GSN7Q6C537', legalName: 'Commonwealth Bank of Australia', countryIso2: 'AU', auAbn: '48123123124' }),
  qbe: Object.freeze({ lei: '549300D2FBW76FPUSG65', legalName: 'QBE Insurance Group Limited', countryIso2: 'AU', auAbn: '28008485014' }),
  iag: Object.freeze({ lei: '549300PFEWKNHRG25N08', legalName: 'Insurance Australia Group Limited', countryIso2: 'AU', auAbn: '60090739923' }),
  suncorp: Object.freeze({ lei: '549300BVOKRTHDIWVT46', legalName: 'Suncorp Group Limited', countryIso2: 'AU', auAbn: '66145290124' }),
  ubs: Object.freeze({ lei: '549300SZJ9VS8SGXAN81', legalName: 'UBS Group AG', countryIso2: 'CH' }),
});

for (const [k, c] of Object.entries(GLOBAL_CORPS)) {
  const res = validateGlobalCorporateIdentifier(c);
  if (!res.ok) throw new Error(`global-corp-const-invalid (${k}): ${res.errors.join('; ')}`);
}

// Murakumo Qwen4-35B-A3B drafted falsifiers & regional hazard/carbon resilience notes
// PROMPT_SHA256 = 72cbd334c724c0a550b424aff0c0cc99eb6dd321dc6ec1afa55e23026c8ef097
const MURAKUMO_PHASE7_NOTES: Record<
  GlobalInternationalBuildingId,
  {
    readonly falsifiers: {
      readonly basement: readonly [string, string];
      readonly podium: readonly [string, string];
      readonly mechanicalTransfer: readonly [string, string];
      readonly officeTower: readonly [string, string];
      readonly curtainWallWwr: readonly [string, string];
      readonly coreShafts: readonly [string, string];
      readonly rooftop: readonly [string, string];
    };
    readonly resilienceNotes: {
      readonly floodOrHazardBcp: string;
      readonly statutoryInspectionCompliance: string;
      readonly carbonNetZeroRetrofit: string;
    };
  }
> = {
  "one-world-trade-center": {
    "falsifiers": {
      "basement": [
        "As-built pile section drawings contradict photo-inferred deep pile foundation depth",
        "Survey of LL11 slab elevation contradicts photo-inferred basement ceiling height"
      ],
      "podium": [
        "Core wall thickness measurement contradicts photo-inferred podium structural wall size",
        "As-built MEP drawings contradict photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement detail contradicts photo-inferred transfer beam depth",
        "Strain gauge data contradicts photo-inferred transfer load distribution"
      ],
      "officeTower": [
        "Core wall core-out drawings contradict photo-inferred office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal camera survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall thickness survey contradicts photo-inferred core shaft wall size",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "FEMA Zone AE requires verified LL11 flood-proofing detail and barrier continuity at grade",
      "statutoryInspectionCompliance": "NYC LL11/LL97 core-out and MEP as-builts must align with DCSC and FDNY records",
      "carbonNetZeroRetrofit": "Core-out retrofit scope must be verified against NYC Climate Action Plan benchmarks"
    }
  },
  "empire-state-building": {
    "falsifiers": {
      "basement": [
        "As-built foundation drawing contradicts photo-inferred 1931 caisson depth",
        "Survey of basement column spacing contradicts photo-inferred historic grid"
      ],
      "podium": [
        "Limestone facade thickness measurement contradicts photo-inferred Art Deco wall depth",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer beam reinforcement contradicts photo-inferred 1931 transfer slab detail",
        "Strain data contradicts photo-inferred transfer load path"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred 1931 office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred limestone spandrel U-value",
        "As-built glazing spec contradicts photo-inferred window transom detail"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred 1931 core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "NYC LL11 flood barrier and sump pump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "NYC DCSC and FDNY records must align with LL11/LL97 deep retrofit as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against NYC Climate Action Plan 2030 benchmarks"
    }
  },
  "30-hudson-yards": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred rail deck pile depth",
        "Survey of basement slab contradicts photo-inferred rail deck isolation joint"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred cantilever transfer depth",
        "Strain data contradicts photo-inferred Edge deck load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "West Side rail deck flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "NYC DCSC and FDNY records must align with LL11/LL97 as-builts over active rail",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against NYC Climate Action Plan 2030 benchmarks"
    }
  },
  "22-bishopsgate": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Thames tidal pile depth",
        "Survey of basement slab contradicts photo-inferred tidal barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred transfer beam depth",
        "Strain data contradicts photo-inferred transfer load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Thames tidal flood barrier and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "UK BSA 2022 and Fire Safety Order records must align with as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against UK MEES EPC and Net Zero benchmarks"
    }
  },
  "the-shard": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Southwark pile depth",
        "Survey of basement slab contradicts photo-inferred flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred tapered transfer depth",
        "Strain data contradicts photo-inferred spire load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred tapered office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred tapered window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred tapered core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Southwark flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "UK BSA 2022 Golden Thread records must align with as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against UK MEES EPC and Net Zero benchmarks"
    }
  },
  "one-canada-square": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Canary Wharf pile depth",
        "Survey of basement slab contradicts photo-inferred tidal barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred pyramid transfer depth",
        "Strain data contradicts photo-inferred pyramid load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred pyramid office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred stainless steel spandrel U-value",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred pyramid core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Canary Wharf tidal flood barrier and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "UK BSA 2022 and MEES EPC records must align with as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against UK MEES EPC and Net Zero benchmarks"
    }
  },
  "tour-first": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred La Defense pile depth",
        "Survey of basement slab contradicts photo-inferred flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred IGH transfer depth",
        "Strain data contradicts photo-inferred IGH load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred IGH office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred IGH core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "La Defense flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "Eurocodes and EU EPBD records must align with Decret Tertiaire as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against EU EPBD and Decret Tertiaire benchmarks"
    }
  },
  "tour-majunga": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred La Defense pile depth",
        "Survey of basement slab contradicts photo-inferred flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred bioclimatic transfer depth",
        "Strain data contradicts photo-inferred bioclimatic load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred bioclimatic office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred loggia U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred bioclimatic core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "La Defense flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "Eurocodes and EU EPBD records must align with HQE as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against EU EPBD and HQE benchmarks"
    }
  },
  "tour-hekla": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred La Defense pile depth",
        "Survey of basement slab contradicts photo-inferred flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred faceted transfer depth",
        "Strain data contradicts photo-inferred faceted load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred faceted office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred brise-soleil U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred faceted core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "La Defense flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "Eurocodes and RE2020 records must align with Decret Tertiaire as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against EU EPBD and RE2020 benchmarks"
    }
  },
  "mbfc-tower-3": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Marina Bay pile depth",
        "Survey of basement slab contradicts photo-inferred district cooling duct detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred district cooling transfer depth",
        "Strain data contradicts photo-inferred district cooling load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Marina Bay flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "BCA Building Control Act records must align with Green Mark as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against BCA Green Mark Platinum benchmarks"
    }
  },
  "capitaspring": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Raffles Place pile depth",
        "Survey of basement slab contradicts photo-inferred Green Oasis void detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred biophilic void transfer depth",
        "Strain data contradicts photo-inferred biophilic void load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred biophilic void office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred Green Oasis void U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred biophilic void core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Raffles Place flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "BCA Building Control Act records must align with Green Mark Platinum as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against BCA Green Mark Platinum benchmarks"
    }
  },
  "guoco-tower": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Tanjong Pagar pile depth",
        "Survey of basement slab contradicts photo-inferred MRT integration detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred MRT integration transfer depth",
        "Strain data contradicts photo-inferred MRT integration load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred MRT integration office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred MRT integration U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred MRT integration core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Tanjong Pagar flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "BCA periodic inspection records must align with MRT integration as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against BCA Green Mark benchmarks"
    }
  },
  "salesforce-tower-sydney": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Circular Quay pile depth",
        "Survey of basement slab contradicts photo-inferred harbour flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred Circular Quay transfer depth",
        "Strain data contradicts photo-inferred Circular Quay load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Circular Quay harbour flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "NCC and NABERS 6-Star records must align with NSW Digital Twin as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against NABERS 6-Star and NSW benchmarks"
    }
  },
  "crown-sydney-barangaroo": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Barangaroo pile depth",
        "Survey of basement slab contradicts photo-inferred harbour flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred twisted facade transfer depth",
        "Strain data contradicts photo-inferred twisted facade load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred twisted facade office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred twisted facade U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred twisted facade core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop antenna array count"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Barangaroo harbour flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "NCC records must align with bushfire smoke HVAC and coastal wind as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against NABERS and NSW benchmarks"
    }
  },
  "chifley-tower": {
    "falsifiers": {
      "basement": [
        "As-built pile section contradicts photo-inferred Chifley Square pile depth",
        "Survey of basement slab contradicts photo-inferred harbour flood barrier detail"
      ],
      "podium": [
        "Core wall thickness contradicts photo-inferred podium structural wall size",
        "As-built MEP drawing contradicts photo-inferred podium mechanical room location"
      ],
      "mechanicalTransfer": [
        "Transfer slab reinforcement contradicts photo-inferred steel frame transfer depth",
        "Strain data contradicts photo-inferred steel frame load distribution"
      ],
      "officeTower": [
        "Core-out drawing contradicts photo-inferred steel frame office floor plate depth",
        "Curtain wall module count contradicts photo-inferred facade panel count"
      ],
      "curtainWallWwr": [
        "Thermal survey contradicts photo-inferred window U-value rating",
        "As-built glazing spec contradicts photo-inferred spandrel panel opacity"
      ],
      "coreShafts": [
        "Shaft wall survey contradicts photo-inferred steel frame core shaft wall thickness",
        "As-built shaft layout contradicts photo-inferred elevator bank count"
      ],
      "rooftop": [
        "Roof mechanical drawing contradicts photo-inferred rooftop mechanical enclosure size",
        "Drone survey contradicts photo-inferred rooftop TMD mass detail"
      ]
    },
    "resilienceNotes": {
      "floodOrHazardBcp": "Chifley Square flood resilience and sump redundancy must be verified against as-builts",
      "statutoryInspectionCompliance": "NCC and NABERS retrofit records must align with 1992 steel frame as-builts",
      "carbonNetZeroRetrofit": "Retrofit scope must be verified against NABERS and NSW benchmarks"
    }
  }
};

// Regional building, fire, carbon, property, hazard & insurance statutory frameworks
const REGIONAL_STATUTES: Record<GlobalInternationalRegionId, readonly GlobalBuildingStatuteEntry[]> = Object.freeze({
  'us-nyc-midtown': Object.freeze([
    { key: 'nyc-ll11', jurisdiction: 'US-NYC', statuteId: 'NYC-LL11-FISP', title: 'NYC Local Law 11 (Facade Inspection & Safety Program)', authority: 'NYC Department of Buildings', relevantProvisions: '1 RCNY 103-04 5-year facade inspection cycles', domainScope: 'building-safety', sourceUrl: 'https://www.nyc.gov/site/buildings/safety/facade-local-law.page' },
    { key: 'nyc-ll97', jurisdiction: 'US-NYC', statuteId: 'NYC-LL97-2019', title: 'NYC Local Law 97 (Climate Mobilization Act)', authority: 'NYC DOB', relevantProvisions: 'Admin Code Art. 320 GHG emissions caps 2024/2030/2035', domainScope: 'carbon-esg', sourceUrl: 'https://www.nyc.gov/site/sustainablebuildings/ll97/local-law-97.page' },
    { key: 'ibc-nfpa', jurisdiction: 'US-NYC', statuteId: 'US-IBC-NFPA-72-13', title: 'International Building Code & NFPA 13/72/101', authority: 'ICC / NFPA / FDNY', relevantProvisions: 'High-rise fire-resistance, sprinklers, stair pressurization', domainScope: 'fire', sourceUrl: 'https://codes.iccsafe.org/' },
    { key: 'fema-nfhl', jurisdiction: 'US-NYC', statuteId: 'US-FEMA-NFHL-44CFR', title: 'FEMA National Flood Hazard Layer & Appendix G', authority: 'FEMA / NYC DOB', relevantProvisions: 'Zone AE/VE dry floodproofing & elevation of critical MEP', domainScope: 'hazard-zoning', sourceUrl: 'https://msc.fema.gov/' },
    { key: 'ny-rpl', jurisdiction: 'US-NYC', statuteId: 'NY-RPL-COMMERCIAL', title: 'NY Real Property Law & NYC ACRIS Recording', authority: 'NY State / NYC DOF', relevantProvisions: 'Commercial leases, ground leases, title deeds & mortgages', domainScope: 'lease-property', sourceUrl: 'https://www.nyc.gov/site/finance/property/acris.page' },
    { key: 'ny-ins', jurisdiction: 'US-NYC', statuteId: 'NY-INS-LAW-ART34', title: 'New York Insurance Law (Property/Casualty & TRIA)', authority: 'NY DFS / US Treasury', relevantProvisions: 'Commercial all-risk, BI, flood & certified terrorism cover', domainScope: 'insurance-liability', sourceUrl: 'https://www.dfs.ny.gov/' },
  ]),
  'gb-london-city': Object.freeze([
    { key: 'uk-bsa-2022', jurisdiction: 'GB-ENG', statuteId: 'UK-BSA-2022', title: 'UK Building Safety Act 2022', authority: 'Building Safety Regulator (HSE)', relevantProvisions: 'Part 4 Higher-Risk Buildings, Golden Thread digital records', domainScope: 'building-safety', sourceUrl: 'https://www.legislation.gov.uk/ukpga/2022/30' },
    { key: 'uk-fso-2005', jurisdiction: 'GB-ENG', statuteId: 'UK-RRFSO-2005', title: 'Regulatory Reform (Fire Safety) Order 2005', authority: 'London Fire Brigade', relevantProvisions: 'Responsible Person fire risk assessment & compartmentation', domainScope: 'fire', sourceUrl: 'https://www.legislation.gov.uk/uksi/2005/1541' },
    { key: 'uk-mees', jurisdiction: 'GB-ENG', statuteId: 'UK-MEES-EPC-2015', title: 'Energy Efficiency (Private Rented Property) MEES Regulations', authority: 'UK DESNZ', relevantProvisions: 'Non-domestic minimum EPC B trajectory & disclosure', domainScope: 'carbon-esg', sourceUrl: 'https://www.legislation.gov.uk/uksi/2015/962' },
    { key: 'uk-lra-2002', jurisdiction: 'GB-ENG', statuteId: 'UK-LRA-2002-HMLR', title: 'Land Registration Act 2002 & Landlord and Tenant Act 1954', authority: 'HM Land Registry', relevantProvisions: 'Freehold/leasehold title register, FRI commercial leases', domainScope: 'lease-property', sourceUrl: 'https://www.legislation.gov.uk/ukpga/2002/9' },
    { key: 'uk-ea-flood', jurisdiction: 'GB-ENG', statuteId: 'UK-EA-THAMES-2100', title: 'Environment Agency Flood Risk & Thames Estuary 2100', authority: 'UK Environment Agency', relevantProvisions: 'Tidal surge barrier & Flood Zone 3 basement resilience', domainScope: 'hazard-zoning', sourceUrl: 'https://www.gov.uk/government/organisations/environment-agency' },
    { key: 'uk-ia-2015', jurisdiction: 'GB-ENG', statuteId: 'UK-INSURANCE-ACT-2015', title: 'UK Insurance Act 2015 & LOLER 1998 Lift Examination', authority: 'FCA / PRA / HSE', relevantProvisions: 'Fair presentation duty, 6-monthly lift inspection compliance', domainScope: 'insurance-liability', sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/4' },
  ]),
  'fr-paris-ladefense': Object.freeze([
    { key: 'fr-cch-igh', jurisdiction: 'FR-EU', statuteId: 'FR-CCH-IGH-R146', title: 'Code de la construction et de l habitation (IGH)', authority: 'Prefecture des Hauts-de-Seine', relevantProvisions: 'Art. R146-1 to R146-35 high-rise compartmentation & SSIAP', domainScope: 'building-safety', sourceUrl: 'https://www.legifrance.gouv.fr/' },
    { key: 'eu-eurocodes', jurisdiction: 'FR-EU', statuteId: 'EU-EN-1990-1998', title: 'Eurocodes Structural Design (EN 1990-1998)', authority: 'CEN / AFNOR', relevantProvisions: 'Wind, seismic, steel/composite & fire resistance actions', domainScope: 'fire', sourceUrl: 'https://eurocodes.jrc.ec.europa.eu/' },
    { key: 'eu-epbd-dt', jurisdiction: 'FR-EU', statuteId: 'EU-EPBD-FR-DECRET-TERTIAIRE', title: 'EU EPBD (2024/1275) & France Decret Tertiaire (ELAN)', authority: 'EU / ADEME OPERAT', relevantProvisions: '-40% (2030), -50% (2040), -60% (2050) tertiary energy cuts', domainScope: 'carbon-esg', sourceUrl: 'https://operat.ademe.fr/' },
    { key: 'fr-ppri', jurisdiction: 'FR-EU', statuteId: 'FR-GEORISQUES-PPRI-SEINE', title: 'PPRI Vallee de la Seine (Hauts-de-Seine)', authority: 'DRIEAT / Georisques', relevantProvisions: 'Centennial Seine flood evacuation & below-grade power elevation', domainScope: 'hazard-zoning', sourceUrl: 'https://www.georisques.gouv.fr/' },
    { key: 'fr-bail', jurisdiction: 'FR-EU', statuteId: 'FR-CODE-COMMERCE-L145', title: 'Code de commerce Art. L145 (Bail Commercial 3-6-9) & DVF', authority: 'DGFiP / Legifrance', relevantProvisions: 'Commercial leases, green lease annex (Art. L125-9)', domainScope: 'lease-property', sourceUrl: 'https://app.dvf.etalab.gouv.fr/' },
    { key: 'fr-assur', jurisdiction: 'FR-EU', statuteId: 'FR-CODE-ASSURANCES-L242', title: 'Code des assurances (Dommages-Ouvrage & CatNat)', authority: 'ACPR', relevantProvisions: '10-year decennial structural liability & CatNat natural disaster', domainScope: 'insurance-liability', sourceUrl: 'https://www.legifrance.gouv.fr/' },
  ]),
  'sg-singapore-marina': Object.freeze([
    { key: 'sg-bca-act', jurisdiction: 'SG', statuteId: 'SG-BCA-CAP29-PSI', title: 'Singapore Building Control Act (Periodic Structural Inspection)', authority: 'Building and Construction Authority (BCA)', relevantProvisions: '5-year PSI for non-residential buildings & facade inspection', domainScope: 'building-safety', sourceUrl: 'https://www1.bca.gov.sg/' },
    { key: 'sg-fsa', jurisdiction: 'SG', statuteId: 'SG-SCDF-FSA-CAP109A', title: 'Fire Safety Act & SCDF Fire Code', authority: 'Singapore Civil Defence Force (SCDF)', relevantProvisions: 'Annual Fire Certificate, refuge floors & lift homing', domainScope: 'fire', sourceUrl: 'https://www.scdf.gov.sg/' },
    { key: 'sg-greenmark', jurisdiction: 'SG', statuteId: 'SG-BCA-GREEN-MARK-2021', title: 'BCA Green Mark & Mandatory Energy Audit Code', authority: 'BCA', relevantProvisions: 'Chiller plant kW/RT efficiency & Super Low Energy (SLE)', domainScope: 'carbon-esg', sourceUrl: 'https://www1.bca.gov.sg/buildsg/sustainability/green-mark-certification-scheme' },
    { key: 'sg-pub-drain', jurisdiction: 'SG', statuteId: 'SG-PUB-COP-SDD', title: 'PUB Code of Practice on Surface Water Drainage & Coastal Protection', authority: 'PUB Singapore', relevantProvisions: 'Minimum platform levels & basement flood barriers', domainScope: 'hazard-zoning', sourceUrl: 'https://www.pub.gov.sg/' },
    { key: 'sg-lta-ura', jurisdiction: 'SG', statuteId: 'SG-URA-SLA-LAND-TITLES', title: 'Land Titles Act & URA Planning Act', authority: 'URA / SLA', relevantProvisions: '99-year state leasehold, strata subdivisions & gross plot ratio', domainScope: 'lease-property', sourceUrl: 'https://www.ura.gov.sg/' },
    { key: 'sg-ins-act', jurisdiction: 'SG', statuteId: 'SG-MAS-INSURANCE-ACT', title: 'Insurance Act 1966 & Workplace Safety (Lift/Escalator)', authority: 'MAS / BCA', relevantProvisions: 'Permit-to-Operate lift compliance & all-risk property/BI', domainScope: 'insurance-liability', sourceUrl: 'https://sso.agc.gov.sg/' },
  ]),
  'au-sydney-cbd': Object.freeze([
    { key: 'au-ncc', jurisdiction: 'AU-NSW', statuteId: 'AU-ABCB-NCC-2022', title: 'Australia National Construction Code (NCC Volume One)', authority: 'ABCB / NSW Building Commission', relevantProvisions: 'Class 5/6 high-rise structure, fire & Section J energy', domainScope: 'building-safety', sourceUrl: 'https://ncc.abcb.gov.au/' },
    { key: 'nsw-afss', jurisdiction: 'AU-NSW', statuteId: 'NSW-EPAA-AFSS', title: 'NSW Environmental Planning & Assessment Reg (Annual Fire Safety Statement)', authority: 'NSW Planning / Fire and Rescue NSW', relevantProvisions: 'Mandatory Annual Fire Safety Statement (AFSS) certification', domainScope: 'fire', sourceUrl: 'https://legislation.nsw.gov.au/' },
    { key: 'au-nabers', jurisdiction: 'AU-NSW', statuteId: 'AU-CBD-ACT-NABERS', title: 'Commercial Building Disclosure Act & NABERS Energy/Water', authority: 'DCCEEW / NSW DCCEEW', relevantProvisions: 'Mandatory BEEC disclosure for >=1,000 sqm offices', domainScope: 'carbon-esg', sourceUrl: 'https://www.nabers.gov.au/' },
    { key: 'nsw-hazard', jurisdiction: 'AU-NSW', statuteId: 'NSW-COASTAL-BUSHFIRE-AS1170', title: 'AS/NZS 1170 Wind Actions & NSW Bushfire Smoke HVAC Guidance', authority: 'Standards Australia / NSW RFS', relevantProvisions: 'Harbour wind damping (TMD) & MERV-13/HEPA smoke filtration', domainScope: 'hazard-zoning', sourceUrl: 'https://www.planning.nsw.gov.au/' },
    { key: 'nsw-rpa', jurisdiction: 'AU-NSW', statuteId: 'NSW-REAL-PROPERTY-ACT-1900', title: 'NSW Real Property Act 1900 (Torrens Title) & NSW Digital Twin', authority: 'NSW Land Registry Services / DCS', relevantProvisions: 'Torrens freehold/strata titles & Valuer General benchmarks', domainScope: 'lease-property', sourceUrl: 'https://www.spatial.nsw.gov.au/' },
    { key: 'au-ica', jurisdiction: 'AU-NSW', statuteId: 'AU-INSURANCE-CONTRACTS-1984', title: 'Australia Insurance Contracts Act 1984', authority: 'APRA / ASIC', relevantProvisions: 'Industrial Special Risks (ISR), BI & AFSS non-compliance exclusions', domainScope: 'insurance-liability', sourceUrl: 'https://www.legislation.gov.au/' },
  ]),
});

// Live Open-Meteo baseline snapshots recorded 2027-01-01T05:00Z for fail-closed /ipfs fallback.
const OPEN_METEO_BASELINES: Record<GlobalInternationalRegionId, GlobalCityWeatherObservation> = Object.freeze({
  'us-nyc-midtown': {
    schema: GLOBAL_WEATHER_SCHEMA,
    rid: rid('weather-us-nyc-midtown'),
    regionId: 'us-nyc-midtown',
    cityNameEn: 'New York City',
    countryIso2: 'US',
    kotobaType: ':weather/GlobalCityObservation',
    provider: 'open-meteo-api',
    observedAt: '2027-01-01T05:00:00.000Z',
    tempC: -0.1,
    humidityPct: 68,
    pressureHpa: 1020.0,
    precipitationMmH: 0,
    windSpeedMs: 2.33,
    windDirectionDeg: 25,
    gustMs: 4.9,
    wmoWeatherCode: 0,
    conditionText: 'Clear sky',
    hazardAdvisoryFlag: false,
    epistemicStatus: 'observed',
    dataOrigin: 'pinned-ipfs-baseline',
    license: 'Open-Meteo Public Weather API (CC BY 4.0 / WMO public meteorological data)',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    externalBrowserHostsRequired: [],
    sourceUrl: buildOpenMeteoCityUrl(40.7484, -73.9857),
  },
  'gb-london-city': {
    schema: GLOBAL_WEATHER_SCHEMA,
    rid: rid('weather-gb-london-city'),
    regionId: 'gb-london-city',
    cityNameEn: 'London',
    countryIso2: 'GB',
    kotobaType: ':weather/GlobalCityObservation',
    provider: 'open-meteo-api',
    observedAt: '2027-01-01T05:00:00.000Z',
    tempC: 4.0,
    humidityPct: 82,
    pressureHpa: 987.3,
    precipitationMmH: 0.08,
    windSpeedMs: 2.3,
    windDirectionDeg: 136,
    gustMs: 4.9,
    wmoWeatherCode: 51,
    conditionText: 'Drizzle',
    hazardAdvisoryFlag: false,
    epistemicStatus: 'observed',
    dataOrigin: 'pinned-ipfs-baseline',
    license: 'Open-Meteo Public Weather API (CC BY 4.0 / WMO public meteorological data)',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    externalBrowserHostsRequired: [],
    sourceUrl: buildOpenMeteoCityUrl(51.5145, -0.0828),
  },
  'fr-paris-ladefense': {
    schema: GLOBAL_WEATHER_SCHEMA,
    rid: rid('weather-fr-paris-ladefense'),
    regionId: 'fr-paris-ladefense',
    cityNameEn: 'Paris La Defense',
    countryIso2: 'FR',
    kotobaType: ':weather/GlobalCityObservation',
    provider: 'open-meteo-api',
    observedAt: '2027-01-01T05:00:00.000Z',
    tempC: 5.1,
    humidityPct: 85,
    pressureHpa: 993.8,
    precipitationMmH: 0,
    windSpeedMs: 4.25,
    windDirectionDeg: 204,
    gustMs: 9.9,
    wmoWeatherCode: 61,
    conditionText: 'Rain',
    hazardAdvisoryFlag: false,
    epistemicStatus: 'observed',
    dataOrigin: 'pinned-ipfs-baseline',
    license: 'Open-Meteo Public Weather API (CC BY 4.0 / WMO public meteorological data)',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    externalBrowserHostsRequired: [],
    sourceUrl: buildOpenMeteoCityUrl(48.8889, 2.2439),
  },
  'sg-singapore-marina': {
    schema: GLOBAL_WEATHER_SCHEMA,
    rid: rid('weather-sg-singapore-marina'),
    regionId: 'sg-singapore-marina',
    cityNameEn: 'Singapore Marina Bay',
    countryIso2: 'SG',
    kotobaType: ':weather/GlobalCityObservation',
    provider: 'open-meteo-api',
    observedAt: '2027-01-01T05:00:00.000Z',
    tempC: 27.0,
    humidityPct: 84,
    pressureHpa: 1012.7,
    precipitationMmH: 0.1,
    windSpeedMs: 3.15,
    windDirectionDeg: 27,
    gustMs: 9.0,
    wmoWeatherCode: 51,
    conditionText: 'Drizzle',
    hazardAdvisoryFlag: false,
    epistemicStatus: 'observed',
    dataOrigin: 'pinned-ipfs-baseline',
    license: 'Open-Meteo Public Weather API (CC BY 4.0 / WMO public meteorological data)',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    externalBrowserHostsRequired: [],
    sourceUrl: buildOpenMeteoCityUrl(1.2804, 103.8501),
  },
  'au-sydney-cbd': {
    schema: GLOBAL_WEATHER_SCHEMA,
    rid: rid('weather-au-sydney-cbd'),
    regionId: 'au-sydney-cbd',
    cityNameEn: 'Sydney CBD',
    countryIso2: 'AU',
    kotobaType: ':weather/GlobalCityObservation',
    provider: 'open-meteo-api',
    observedAt: '2027-01-01T05:00:00.000Z',
    tempC: 20.6,
    humidityPct: 62,
    pressureHpa: 1009.1,
    precipitationMmH: 0,
    windSpeedMs: 7.17,
    windDirectionDeg: 176,
    gustMs: 16.7,
    wmoWeatherCode: 0,
    conditionText: 'Clear sky',
    hazardAdvisoryFlag: false,
    epistemicStatus: 'observed',
    dataOrigin: 'pinned-ipfs-baseline',
    license: 'Open-Meteo Public Weather API (CC BY 4.0 / WMO public meteorological data)',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    externalBrowserHostsRequired: [],
    sourceUrl: buildOpenMeteoCityUrl(-33.8642, 151.2089),
  },
});

// Complete 195 Sovereign States: 193 UN Member States + 2 UN Observer States (VA=336, PS=275)
const UN_195_TUPLES: readonly [string, string, string, 'member' | 'observer', GlobalCountryBridgeEntry['macroRegion'], GlobalFlagshipRegionId][] = [
  ['AF', '004', 'Afghanistan', 'member', 'asia', 'sg-singapore-marina'],
  ['AL', '008', 'Albania', 'member', 'europe', 'fr-paris-ladefense'],
  ['DZ', '012', 'Algeria', 'member', 'africa', 'fr-paris-ladefense'],
  ['AD', '020', 'Andorra', 'member', 'europe', 'fr-paris-ladefense'],
  ['AO', '024', 'Angola', 'member', 'africa', 'fr-paris-ladefense'],
  ['AG', '028', 'Antigua and Barbuda', 'member', 'americas', 'us-nyc-midtown'],
  ['AR', '032', 'Argentina', 'member', 'americas', 'us-nyc-midtown'],
  ['AM', '051', 'Armenia', 'member', 'asia', 'fr-paris-ladefense'],
  ['AU', '036', 'Australia', 'member', 'oceania', 'au-sydney-cbd'],
  ['AT', '040', 'Austria', 'member', 'europe', 'fr-paris-ladefense'],
  ['AZ', '031', 'Azerbaijan', 'member', 'asia', 'fr-paris-ladefense'],
  ['BS', '044', 'Bahamas', 'member', 'americas', 'us-nyc-midtown'],
  ['BH', '048', 'Bahrain', 'member', 'asia', 'sg-singapore-marina'],
  ['BD', '050', 'Bangladesh', 'member', 'asia', 'sg-singapore-marina'],
  ['BB', '052', 'Barbados', 'member', 'americas', 'us-nyc-midtown'],
  ['BY', '112', 'Belarus', 'member', 'europe', 'fr-paris-ladefense'],
  ['BE', '056', 'Belgium', 'member', 'europe', 'fr-paris-ladefense'],
  ['BZ', '084', 'Belize', 'member', 'americas', 'us-nyc-midtown'],
  ['BJ', '204', 'Benin', 'member', 'africa', 'fr-paris-ladefense'],
  ['BT', '064', 'Bhutan', 'member', 'asia', 'sg-singapore-marina'],
  ['BO', '068', 'Bolivia', 'member', 'americas', 'us-nyc-midtown'],
  ['BA', '070', 'Bosnia and Herzegovina', 'member', 'europe', 'fr-paris-ladefense'],
  ['BW', '072', 'Botswana', 'member', 'africa', 'gb-london-city'],
  ['BR', '076', 'Brazil', 'member', 'americas', 'us-nyc-midtown'],
  ['BN', '096', 'Brunei Darussalam', 'member', 'asia', 'sg-singapore-marina'],
  ['BG', '100', 'Bulgaria', 'member', 'europe', 'fr-paris-ladefense'],
  ['BF', '854', 'Burkina Faso', 'member', 'africa', 'fr-paris-ladefense'],
  ['BI', '108', 'Burundi', 'member', 'africa', 'fr-paris-ladefense'],
  ['CV', '132', 'Cabo Verde', 'member', 'africa', 'fr-paris-ladefense'],
  ['KH', '116', 'Cambodia', 'member', 'asia', 'sg-singapore-marina'],
  ['CM', '120', 'Cameroon', 'member', 'africa', 'fr-paris-ladefense'],
  ['CA', '124', 'Canada', 'member', 'americas', 'us-nyc-midtown'],
  ['CF', '140', 'Central African Republic', 'member', 'africa', 'fr-paris-ladefense'],
  ['TD', '148', 'Chad', 'member', 'africa', 'fr-paris-ladefense'],
  ['CL', '152', 'Chile', 'member', 'americas', 'us-nyc-midtown'],
  ['CN', '156', 'China', 'member', 'asia', 'jp-tokyo-marunouchi'],
  ['CO', '170', 'Colombia', 'member', 'americas', 'us-nyc-midtown'],
  ['KM', '174', 'Comoros', 'member', 'africa', 'fr-paris-ladefense'],
  ['CG', '178', 'Congo', 'member', 'africa', 'fr-paris-ladefense'],
  ['CR', '188', 'Costa Rica', 'member', 'americas', 'us-nyc-midtown'],
  ['CI', '384', "Cote d'Ivoire", 'member', 'africa', 'fr-paris-ladefense'],
  ['HR', '191', 'Croatia', 'member', 'europe', 'fr-paris-ladefense'],
  ['CU', '192', 'Cuba', 'member', 'americas', 'us-nyc-midtown'],
  ['CY', '196', 'Cyprus', 'member', 'europe', 'gb-london-city'],
  ['CZ', '203', 'Czechia', 'member', 'europe', 'fr-paris-ladefense'],
  ['KP', '408', "Democratic People's Republic of Korea", 'member', 'asia', 'jp-tokyo-marunouchi'],
  ['CD', '180', 'Democratic Republic of the Congo', 'member', 'africa', 'fr-paris-ladefense'],
  ['DK', '208', 'Denmark', 'member', 'europe', 'gb-london-city'],
  ['DJ', '262', 'Djibouti', 'member', 'africa', 'fr-paris-ladefense'],
  ['DM', '212', 'Dominica', 'member', 'americas', 'us-nyc-midtown'],
  ['DO', '214', 'Dominican Republic', 'member', 'americas', 'us-nyc-midtown'],
  ['EC', '218', 'Ecuador', 'member', 'americas', 'us-nyc-midtown'],
  ['EG', '818', 'Egypt', 'member', 'africa', 'fr-paris-ladefense'],
  ['SV', '222', 'El Salvador', 'member', 'americas', 'us-nyc-midtown'],
  ['GQ', '226', 'Equatorial Guinea', 'member', 'africa', 'fr-paris-ladefense'],
  ['ER', '232', 'Eritrea', 'member', 'africa', 'fr-paris-ladefense'],
  ['EE', '233', 'Estonia', 'member', 'europe', 'gb-london-city'],
  ['SZ', '748', 'Eswatini', 'member', 'africa', 'gb-london-city'],
  ['ET', '231', 'Ethiopia', 'member', 'africa', 'gb-london-city'],
  ['FJ', '242', 'Fiji', 'member', 'oceania', 'au-sydney-cbd'],
  ['FI', '246', 'Finland', 'member', 'europe', 'gb-london-city'],
  ['FR', '250', 'France', 'member', 'europe', 'fr-paris-ladefense'],
  ['GA', '266', 'Gabon', 'member', 'africa', 'fr-paris-ladefense'],
  ['GM', '270', 'Gambia', 'member', 'africa', 'gb-london-city'],
  ['GE', '268', 'Georgia', 'member', 'asia', 'fr-paris-ladefense'],
  ['DE', '276', 'Germany', 'member', 'europe', 'fr-paris-ladefense'],
  ['GH', '288', 'Ghana', 'member', 'africa', 'gb-london-city'],
  ['GR', '300', 'Greece', 'member', 'europe', 'fr-paris-ladefense'],
  ['GD', '308', 'Grenada', 'member', 'americas', 'us-nyc-midtown'],
  ['GT', '320', 'Guatemala', 'member', 'americas', 'us-nyc-midtown'],
  ['GN', '324', 'Guinea', 'member', 'africa', 'fr-paris-ladefense'],
  ['GW', '624', 'Guinea-Bissau', 'member', 'africa', 'fr-paris-ladefense'],
  ['GY', '328', 'Guyana', 'member', 'americas', 'us-nyc-midtown'],
  ['HT', '332', 'Haiti', 'member', 'americas', 'us-nyc-midtown'],
  ['VA', '336', 'Holy See', 'observer', 'europe', 'fr-paris-ladefense'],
  ['HN', '340', 'Honduras', 'member', 'americas', 'us-nyc-midtown'],
  ['HU', '348', 'Hungary', 'member', 'europe', 'fr-paris-ladefense'],
  ['IS', '352', 'Iceland', 'member', 'europe', 'gb-london-city'],
  ['IN', '356', 'India', 'member', 'asia', 'sg-singapore-marina'],
  ['ID', '360', 'Indonesia', 'member', 'asia', 'sg-singapore-marina'],
  ['IR', '364', 'Iran', 'member', 'asia', 'sg-singapore-marina'],
  ['IQ', '368', 'Iraq', 'member', 'asia', 'fr-paris-ladefense'],
  ['IE', '372', 'Ireland', 'member', 'europe', 'gb-london-city'],
  ['IL', '376', 'Israel', 'member', 'asia', 'fr-paris-ladefense'],
  ['IT', '380', 'Italy', 'member', 'europe', 'fr-paris-ladefense'],
  ['JM', '388', 'Jamaica', 'member', 'americas', 'us-nyc-midtown'],
  ['JP', '392', 'Japan', 'member', 'asia', 'jp-tokyo-marunouchi'],
  ['JO', '400', 'Jordan', 'member', 'asia', 'fr-paris-ladefense'],
  ['KZ', '398', 'Kazakhstan', 'member', 'asia', 'sg-singapore-marina'],
  ['KE', '404', 'Kenya', 'member', 'africa', 'gb-london-city'],
  ['KI', '296', 'Kiribati', 'member', 'oceania', 'au-sydney-cbd'],
  ['KW', '414', 'Kuwait', 'member', 'asia', 'sg-singapore-marina'],
  ['KG', '417', 'Kyrgyzstan', 'member', 'asia', 'sg-singapore-marina'],
  ['LA', '418', "Lao People's Democratic Republic", 'member', 'asia', 'sg-singapore-marina'],
  ['LV', '428', 'Latvia', 'member', 'europe', 'gb-london-city'],
  ['LB', '422', 'Lebanon', 'member', 'asia', 'fr-paris-ladefense'],
  ['LS', '426', 'Lesotho', 'member', 'africa', 'gb-london-city'],
  ['LR', '430', 'Liberia', 'member', 'africa', 'gb-london-city'],
  ['LY', '434', 'Libya', 'member', 'africa', 'fr-paris-ladefense'],
  ['LI', '438', 'Liechtenstein', 'member', 'europe', 'fr-paris-ladefense'],
  ['LT', '440', 'Lithuania', 'member', 'europe', 'gb-london-city'],
  ['LU', '442', 'Luxembourg', 'member', 'europe', 'fr-paris-ladefense'],
  ['MG', '450', 'Madagascar', 'member', 'africa', 'fr-paris-ladefense'],
  ['MW', '454', 'Malawi', 'member', 'africa', 'gb-london-city'],
  ['MY', '458', 'Malaysia', 'member', 'asia', 'sg-singapore-marina'],
  ['MV', '462', 'Maldives', 'member', 'asia', 'sg-singapore-marina'],
  ['ML', '466', 'Mali', 'member', 'africa', 'fr-paris-ladefense'],
  ['MT', '470', 'Malta', 'member', 'europe', 'fr-paris-ladefense'],
  ['MH', '584', 'Marshall Islands', 'member', 'oceania', 'au-sydney-cbd'],
  ['MR', '478', 'Mauritania', 'member', 'africa', 'fr-paris-ladefense'],
  ['MU', '480', 'Mauritius', 'member', 'africa', 'sg-singapore-marina'],
  ['MX', '484', 'Mexico', 'member', 'americas', 'us-nyc-midtown'],
  ['FM', '583', 'Micronesia', 'member', 'oceania', 'au-sydney-cbd'],
  ['MC', '492', 'Monaco', 'member', 'europe', 'fr-paris-ladefense'],
  ['MN', '496', 'Mongolia', 'member', 'asia', 'jp-tokyo-marunouchi'],
  ['ME', '499', 'Montenegro', 'member', 'europe', 'fr-paris-ladefense'],
  ['MA', '504', 'Morocco', 'member', 'africa', 'fr-paris-ladefense'],
  ['MZ', '508', 'Mozambique', 'member', 'africa', 'gb-london-city'],
  ['MM', '104', 'Myanmar', 'member', 'asia', 'sg-singapore-marina'],
  ['NA', '516', 'Namibia', 'member', 'africa', 'gb-london-city'],
  ['NR', '520', 'Nauru', 'member', 'oceania', 'au-sydney-cbd'],
  ['NP', '524', 'Nepal', 'member', 'asia', 'sg-singapore-marina'],
  ['NL', '528', 'Netherlands', 'member', 'europe', 'gb-london-city'],
  ['NZ', '554', 'New Zealand', 'member', 'oceania', 'au-sydney-cbd'],
  ['NI', '558', 'Nicaragua', 'member', 'americas', 'us-nyc-midtown'],
  ['NE', '562', 'Niger', 'member', 'africa', 'fr-paris-ladefense'],
  ['NG', '566', 'Nigeria', 'member', 'africa', 'gb-london-city'],
  ['MK', '807', 'North Macedonia', 'member', 'europe', 'fr-paris-ladefense'],
  ['NO', '578', 'Norway', 'member', 'europe', 'gb-london-city'],
  ['OM', '512', 'Oman', 'member', 'asia', 'sg-singapore-marina'],
  ['PK', '586', 'Pakistan', 'member', 'asia', 'sg-singapore-marina'],
  ['PW', '585', 'Palau', 'member', 'oceania', 'jp-tokyo-marunouchi'],
  ['PA', '591', 'Panama', 'member', 'americas', 'us-nyc-midtown'],
  ['PG', '598', 'Papua New Guinea', 'member', 'oceania', 'au-sydney-cbd'],
  ['PY', '600', 'Paraguay', 'member', 'americas', 'us-nyc-midtown'],
  ['PE', '604', 'Peru', 'member', 'americas', 'us-nyc-midtown'],
  ['PH', '608', 'Philippines', 'member', 'asia', 'sg-singapore-marina'],
  ['PL', '616', 'Poland', 'member', 'europe', 'fr-paris-ladefense'],
  ['PT', '620', 'Portugal', 'member', 'europe', 'fr-paris-ladefense'],
  ['QA', '634', 'Qatar', 'member', 'asia', 'sg-singapore-marina'],
  ['KR', '410', 'Republic of Korea', 'member', 'asia', 'jp-tokyo-marunouchi'],
  ['MD', '498', 'Republic of Moldova', 'member', 'europe', 'fr-paris-ladefense'],
  ['RO', '642', 'Romania', 'member', 'europe', 'fr-paris-ladefense'],
  ['RU', '643', 'Russian Federation', 'member', 'europe', 'fr-paris-ladefense'],
  ['RW', '646', 'Rwanda', 'member', 'africa', 'fr-paris-ladefense'],
  ['KN', '659', 'Saint Kitts and Nevis', 'member', 'americas', 'us-nyc-midtown'],
  ['LC', '662', 'Saint Lucia', 'member', 'americas', 'us-nyc-midtown'],
  ['VC', '670', 'Saint Vincent and the Grenadines', 'member', 'americas', 'us-nyc-midtown'],
  ['WS', '882', 'Samoa', 'member', 'oceania', 'au-sydney-cbd'],
  ['SM', '674', 'San Marino', 'member', 'europe', 'fr-paris-ladefense'],
  ['ST', '678', 'Sao Tome and Principe', 'member', 'africa', 'fr-paris-ladefense'],
  ['SA', '682', 'Saudi Arabia', 'member', 'asia', 'sg-singapore-marina'],
  ['SN', '686', 'Senegal', 'member', 'africa', 'fr-paris-ladefense'],
  ['RS', '688', 'Serbia', 'member', 'europe', 'fr-paris-ladefense'],
  ['SC', '690', 'Seychelles', 'member', 'africa', 'sg-singapore-marina'],
  ['SL', '694', 'Sierra Leone', 'member', 'africa', 'gb-london-city'],
  ['SG', '702', 'Singapore', 'member', 'asia', 'sg-singapore-marina'],
  ['SK', '703', 'Slovakia', 'member', 'europe', 'fr-paris-ladefense'],
  ['SI', '705', 'Slovenia', 'member', 'europe', 'fr-paris-ladefense'],
  ['SB', '090', 'Solomon Islands', 'member', 'oceania', 'au-sydney-cbd'],
  ['SO', '706', 'Somalia', 'member', 'africa', 'gb-london-city'],
  ['ZA', '710', 'South Africa', 'member', 'africa', 'gb-london-city'],
  ['SS', '728', 'South Sudan', 'member', 'africa', 'gb-london-city'],
  ['ES', '724', 'Spain', 'member', 'europe', 'fr-paris-ladefense'],
  ['LK', '144', 'Sri Lanka', 'member', 'asia', 'sg-singapore-marina'],
  ['PS', '275', 'State of Palestine', 'observer', 'asia', 'fr-paris-ladefense'],
  ['SD', '729', 'Sudan', 'member', 'africa', 'gb-london-city'],
  ['SR', '740', 'Suriname', 'member', 'americas', 'us-nyc-midtown'],
  ['SE', '752', 'Sweden', 'member', 'europe', 'gb-london-city'],
  ['CH', '756', 'Switzerland', 'member', 'europe', 'fr-paris-ladefense'],
  ['SY', '760', 'Syrian Arab Republic', 'member', 'asia', 'fr-paris-ladefense'],
  ['TJ', '762', 'Tajikistan', 'member', 'asia', 'sg-singapore-marina'],
  ['TH', '764', 'Thailand', 'member', 'asia', 'sg-singapore-marina'],
  ['TL', '626', 'Timor-Leste', 'member', 'asia', 'au-sydney-cbd'],
  ['TG', '768', 'Togo', 'member', 'africa', 'fr-paris-ladefense'],
  ['TO', '776', 'Tonga', 'member', 'oceania', 'au-sydney-cbd'],
  ['TT', '780', 'Trinidad and Tobago', 'member', 'americas', 'us-nyc-midtown'],
  ['TN', '788', 'Tunisia', 'member', 'africa', 'fr-paris-ladefense'],
  ['TR', '792', 'Turkiye', 'member', 'asia', 'fr-paris-ladefense'],
  ['TM', '795', 'Turkmenistan', 'member', 'asia', 'sg-singapore-marina'],
  ['TV', '798', 'Tuvalu', 'member', 'oceania', 'au-sydney-cbd'],
  ['UG', '800', 'Uganda', 'member', 'africa', 'gb-london-city'],
  ['UA', '804', 'Ukraine', 'member', 'europe', 'fr-paris-ladefense'],
  ['AE', '784', 'United Arab Emirates', 'member', 'asia', 'sg-singapore-marina'],
  ['GB', '826', 'United Kingdom', 'member', 'europe', 'gb-london-city'],
  ['TZ', '834', 'United Republic of Tanzania', 'member', 'africa', 'gb-london-city'],
  ['US', '840', 'United States of America', 'member', 'americas', 'us-nyc-midtown'],
  ['UY', '858', 'Uruguay', 'member', 'americas', 'us-nyc-midtown'],
  ['UZ', '860', 'Uzbekistan', 'member', 'asia', 'sg-singapore-marina'],
  ['VU', '548', 'Vanuatu', 'member', 'oceania', 'au-sydney-cbd'],
  ['VE', '862', 'Venezuela', 'member', 'americas', 'us-nyc-midtown'],
  ['VN', '704', 'Viet Nam', 'member', 'asia', 'sg-singapore-marina'],
  ['YE', '887', 'Yemen', 'member', 'asia', 'sg-singapore-marina'],
  ['ZM', '894', 'Zambia', 'member', 'africa', 'gb-london-city'],
  ['ZW', '716', 'Zimbabwe', 'member', 'africa', 'gb-london-city'],
];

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
  bearingDeg = 12,
): readonly (readonly [number, number])[] {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((centerLat * Math.PI) / 180);
  const rad = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = widthMeters / 2;
  const hd = depthMeters / 2;
  return [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [-hw, -hd],
  ].map(([dx, dy]) => {
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return [round(centerLon + rx / mPerDegLon, 5), round(centerLat + ry / mPerDegLat, 5)] as const;
  });
}

export function deterministicGzipAndCid(rawBytes: Uint8Array) {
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

interface BuildingSpec {
  readonly buildingId: GlobalInternationalBuildingId;
  readonly regionId: GlobalInternationalRegionId;
  readonly overtureBuildingId: string;
  readonly nameEn: string;
  readonly nameLocal: string;
  readonly address: string;
  readonly lat: number;
  readonly lon: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly heightMeters: number;
  readonly floorsAboveGround: number;
  readonly floorsBelowGround: number;
  readonly grossFloorAreaSqm: number;
  readonly completionYear: number;
  readonly structureTypeEn: string;
  readonly usageClass: string;
  readonly zoningCode: string;
  readonly districtEnergyConnected: boolean;
  readonly wikiPk?: string;
  readonly photoUrl: string;
  readonly assessedLandValuePerSqm: number;
  readonly pmlPercent: number;
  readonly noiYieldPercent: number;
  readonly titleRight: GlobalOwnershipValuation['titleRight'];
  readonly ownerKey: keyof typeof GLOBAL_CORPS;
  readonly coOwnerKeys?: readonly (keyof typeof GLOBAL_CORPS)[];
  readonly devKey: keyof typeof GLOBAL_CORPS;
  readonly designKey: keyof typeof GLOBAL_CORPS;
  readonly gcKey: keyof typeof GLOBAL_CORPS;
  readonly amKey: keyof typeof GLOBAL_CORPS;
  readonly pmKey: keyof typeof GLOBAL_CORPS;
  readonly bmKey: keyof typeof GLOBAL_CORPS;
  readonly elevOemKey: keyof typeof GLOBAL_CORPS;
  readonly hvacOemKey: keyof typeof GLOBAL_CORPS;
  readonly powerOemKey: keyof typeof GLOBAL_CORPS;
  readonly fireOemKey: keyof typeof GLOBAL_CORPS;
  readonly insurerPrimaryKey: keyof typeof GLOBAL_CORPS;
  readonly insurerSecondaryKey: keyof typeof GLOBAL_CORPS;
  readonly tenants: readonly {
    readonly key?: keyof typeof GLOBAL_CORPS;
    readonly name: string;
    readonly code: string;
    readonly sector: string;
    readonly tier: string;
  }[];
  readonly esg: readonly {
    readonly scheme: GlobalEsgCertification['scheme'];
    readonly rating: string;
    readonly notes: string;
    readonly status: 'observed' | 'hypothesis';
  }[];
  readonly simulatedOverdueLift?: boolean;
}

const CITY_SPECS: Record<GlobalInternationalRegionId, readonly BuildingSpec[]> = {
  'us-nyc-midtown': [
    {
      buildingId: 'one-world-trade-center',
      regionId: 'us-nyc-midtown',
      overtureBuildingId: 'overture:bldg:us-ny-manhattan-owtc-001',
      nameEn: 'One World Trade Center',
      nameLocal: 'One World Trade Center (285 Fulton St)',
      address: '285 Fulton Street, New York, NY 10007, USA',
      lat: 40.71274,
      lon: -74.01338,
      widthM: 61,
      depthM: 61,
      heightMeters: 541.3,
      floorsAboveGround: 94,
      floorsBelowGround: 5,
      grossFloorAreaSqm: 325279,
      completionYear: 2014,
      structureTypeEn: 'Reinforced concrete core + steel perimeter moment frame',
      usageClass: 'office-observatory',
      zoningCode: 'NYC C5-5 / Special Lower Manhattan District',
      districtEnergyConnected: true,
      wikiPk: 'one-world-trade-center-bim',
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:One_World_Trade_Center',
      assessedLandValuePerSqm: 28500,
      pmlPercent: 2.1,
      noiYieldPercent: 4.8,
      titleRight: 'public-authority-ground-lease',
      ownerKey: 'panynj',
      devKey: 'panynj',
      designKey: 'aecom',
      gcKey: 'turner',
      amKey: 'panynj',
      pmKey: 'cbre',
      bmKey: 'jll',
      elevOemKey: 'otis',
      hvacOemKey: 'carrier',
      powerOemKey: 'coned',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'chubb',
      insurerSecondaryKey: 'aig',
      tenants: [
        { key: 'panynj', name: 'Port Authority of New York and New Jersey', code: '926120', sector: 'Public Transport & Port Administration', tier: 'Public Anchor' },
        { name: 'One World Observatory & Media Tenants', code: '712190', sector: 'Observatory & Commercial Office', tier: 'Floors 100-102 / Office' },
      ],
      esg: [
        { scheme: 'LEED', rating: 'LEED Gold CS', notes: 'Fuel-cell cogeneration, rainwater capture & recycled steel.', status: 'observed' },
        { scheme: 'ENERGY-STAR', rating: 'LL97 benchmark tracked', notes: 'NYC Local Law 97 2024/2030 emissions budget monitoring.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'District steam + ConEd grid factor tracking.', status: 'observed' },
      ],
    },
    {
      buildingId: 'empire-state-building',
      regionId: 'us-nyc-midtown',
      overtureBuildingId: 'overture:bldg:us-ny-manhattan-esb-002',
      nameEn: 'Empire State Building',
      nameLocal: 'Empire State Building (350 Fifth Ave)',
      address: '350 Fifth Avenue, New York, NY 10118, USA',
      lat: 40.74844,
      lon: -73.98566,
      widthM: 60,
      depthM: 129,
      heightMeters: 381.0,
      floorsAboveGround: 102,
      floorsBelowGround: 1,
      grossFloorAreaSqm: 257211,
      completionYear: 1931,
      structureTypeEn: 'Riveted structural steel frame with Indiana limestone facade (deep energy retrofitted)',
      usageClass: 'office-observatory-landmark',
      zoningCode: 'NYC C6-6 / Special Midtown District',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Empire_State_Building',
      assessedLandValuePerSqm: 34000,
      pmlPercent: 2.8,
      noiYieldPercent: 5.1,
      titleRight: 'reit-trust-beneficiary',
      ownerKey: 'esrt',
      devKey: 'esrt',
      designKey: 'aecom',
      gcKey: 'turner',
      amKey: 'esrt',
      pmKey: 'jll',
      bmKey: 'cbre',
      elevOemKey: 'otis',
      hvacOemKey: 'jci',
      powerOemKey: 'coned',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'travelers',
      insurerSecondaryKey: 'chubb',
      tenants: [
        { key: 'microsoft', name: 'LinkedIn / Microsoft Corporation', code: '518210', sector: 'Software & Cloud Services', tier: 'Mid-Rise Office' },
        { key: 'esrt', name: 'Empire State Realty Trust HQ & Observatory', code: '531120', sector: 'Commercial REIT & Observatory', tier: 'Office / 86F & 102F' },
      ],
      esg: [
        { scheme: 'LEED', rating: 'LEED Platinum O+M', notes: 'Deep energy retrofit of 6,514 insulated windows and chiller plant.', status: 'observed' },
        { scheme: 'ENERGY-STAR', rating: 'ENERGY STAR Certified', notes: 'NYC LL97 2030 readiness pathway under ESRT net-zero roadmap.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: '100% renewable wind electricity procurement benchmark.', status: 'observed' },
      ],
      simulatedOverdueLift: true,
    },
    {
      buildingId: '30-hudson-yards',
      regionId: 'us-nyc-midtown',
      overtureBuildingId: 'overture:bldg:us-ny-manhattan-30hy-003',
      nameEn: '30 Hudson Yards',
      nameLocal: '30 Hudson Yards (West Side Rail Deck)',
      address: '30 Hudson Yards, New York, NY 10001, USA',
      lat: 40.75361,
      lon: -74.00050,
      widthM: 66,
      depthM: 72,
      heightMeters: 387.0,
      floorsAboveGround: 73,
      floorsBelowGround: 2,
      grossFloorAreaSqm: 242000,
      completionYear: 2019,
      structureTypeEn: 'Composite steel-concrete core over active West Side rail deck with cantilevered Edge deck',
      usageClass: 'office-observatory-retail',
      zoningCode: 'NYC C6-4 / Special Hudson Yards District',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:30_Hudson_Yards',
      assessedLandValuePerSqm: 26800,
      pmlPercent: 2.3,
      noiYieldPercent: 4.9,
      titleRight: 'co-ownership-strata',
      ownerKey: 'kkr',
      coOwnerKeys: ['wellsfargo', 'wbd'],
      devKey: 'blackrock',
      designKey: 'aecom',
      gcKey: 'turner',
      amKey: 'kkr',
      pmKey: 'cbre',
      bmKey: 'jll',
      elevOemKey: 'otis',
      hvacOemKey: 'trane',
      powerOemKey: 'coned',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'aig',
      insurerSecondaryKey: 'travelers',
      tenants: [
        { key: 'wbd', name: 'Warner Bros. Discovery, Inc.', code: '512110', sector: 'Media & Broadcasting', tier: 'Lower-Mid Tower' },
        { key: 'kkr', name: 'KKR & Co. Inc.', code: '523920', sector: 'Asset Management', tier: 'Upper Tower' },
        { key: 'wellsfargo', name: 'Wells Fargo & Company', code: '522110', sector: 'Commercial Banking', tier: 'Commercial Condominium' },
      ],
      esg: [
        { scheme: 'LEED', rating: 'LEED Gold CS', notes: 'On-site microgrid cogeneration & high-efficiency glazing.', status: 'observed' },
        { scheme: 'ENERGY-STAR', rating: 'LL97 compliance tracked', notes: 'Microgrid heat recovery integrated with rail-deck MEP.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'Tenant sub-metered Scope 2 reporting across commercial condos.', status: 'observed' },
      ],
    },
  ],
  'gb-london-city': [
    {
      buildingId: '22-bishopsgate',
      regionId: 'gb-london-city',
      overtureBuildingId: 'overture:bldg:gb-ldn-city-22bishopsgate-001',
      nameEn: '22 Bishopsgate',
      nameLocal: '22 Bishopsgate, City of London',
      address: '22 Bishopsgate, London EC2N 4BQ, United Kingdom',
      lat: 51.51452,
      lon: -0.08280,
      widthM: 56,
      depthM: 76,
      heightMeters: 278.0,
      floorsAboveGround: 62,
      floorsBelowGround: 3,
      grossFloorAreaSqm: 197000,
      completionYear: 2020,
      structureTypeEn: 'Slip-formed concrete core with steel composite decks over reused piled raft',
      usageClass: 'office-viewing-gallery',
      zoningCode: 'City of London Eastern Cluster Tall Buildings',
      districtEnergyConnected: false,
      wikiPk: '22-bishopsgate-bim',
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:22_Bishopsgate',
      assessedLandValuePerSqm: 22400,
      pmlPercent: 1.6,
      noiYieldPercent: 4.5,
      titleRight: 'freehold-fee-simple',
      ownerKey: 'axa',
      devKey: 'axa',
      designKey: 'balfourBeatty',
      gcKey: 'balfourBeatty',
      amKey: 'axa',
      pmKey: 'savills',
      bmKey: 'cbre',
      elevOemKey: 'kone',
      hvacOemKey: 'siemens',
      powerOemKey: 'schneider',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'aviva',
      insurerSecondaryKey: 'hiscox',
      tenants: [
        { key: 'axa', name: 'AXA Investment Managers & Insurance Hub', code: '65120', sector: 'Insurance & Asset Management', tier: 'Core Office Floors' },
        { key: 'hiscox', name: 'Hiscox Ltd London Market Desk', code: '65120', sector: 'Specialty Insurance', tier: 'High-Rise Floors' },
      ],
      esg: [
        { scheme: 'BREEAM', rating: 'BREEAM Excellent', notes: 'Reused foundations saved embodied carbon; active closed-cavity facade.', status: 'observed' },
        { scheme: 'NABERS-UK', rating: 'MEES EPC A/B pathway', notes: 'UK Building Safety Act 2022 Golden Thread digital O&M.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'REGO renewable electricity & heat-pump operational model.', status: 'observed' },
      ],
    },
    {
      buildingId: 'the-shard',
      regionId: 'gb-london-city',
      overtureBuildingId: 'overture:bldg:gb-ldn-southwark-theshard-002',
      nameEn: 'The Shard',
      nameLocal: 'The Shard (32 London Bridge Street)',
      address: '32 London Bridge Street, London SE1 9SG, United Kingdom',
      lat: 51.50450,
      lon: -0.08650,
      widthM: 54,
      depthM: 54,
      heightMeters: 309.6,
      floorsAboveGround: 72,
      floorsBelowGround: 2,
      grossFloorAreaSqm: 110000,
      completionYear: 2012,
      structureTypeEn: 'Tapered steel-concrete-post-tensioned hybrid spire with ventilated double-skin glass facade',
      usageClass: 'mixed-use-office-hotel-residential',
      zoningCode: 'London Borough of Southwark / London Bridge Opportunity Area',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:The_Shard',
      assessedLandValuePerSqm: 20500,
      pmlPercent: 1.8,
      noiYieldPercent: 4.4,
      titleRight: 'long-leasehold',
      ownerKey: 'britishLand',
      devKey: 'landSec',
      designKey: 'balfourBeatty',
      gcKey: 'balfourBeatty',
      amKey: 'savills',
      pmKey: 'jll',
      bmKey: 'cbre',
      elevOemKey: 'kone',
      hvacOemKey: 'siemens',
      powerOemKey: 'schneider',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'intactUk',
      insurerSecondaryKey: 'aviva',
      tenants: [
        { name: 'London Bridge Office, Hospitality & Viewing Deck', code: '68209', sector: 'Mixed-Use Commercial & Hospitality', tier: 'Floors 2-72' },
        { key: 'savills', name: 'Commercial Asset Management Desk', code: '68320', sector: 'Real Estate Management', tier: 'Office Tier' },
      ],
      esg: [
        { scheme: 'BREEAM', rating: 'BREEAM Excellent', notes: 'CHP plant + extra-white low-iron triple glazing.', status: 'observed' },
        { scheme: 'NABERS-UK', rating: 'BSA 2022 Golden Thread', notes: 'Higher-Risk Building mixed-use safety case structure.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'Combined heat & power carbon intensity tracking.', status: 'observed' },
      ],
      simulatedOverdueLift: true,
    },
    {
      buildingId: 'one-canada-square',
      regionId: 'gb-london-city',
      overtureBuildingId: 'overture:bldg:gb-ldn-canarywharf-1cs-003',
      nameEn: 'One Canada Square',
      nameLocal: 'One Canada Square, Canary Wharf',
      address: 'One Canada Square, Canary Wharf, London E14 5AB, United Kingdom',
      lat: 51.50495,
      lon: -0.01950,
      widthM: 57,
      depthM: 57,
      heightMeters: 235.0,
      floorsAboveGround: 50,
      floorsBelowGround: 3,
      grossFloorAreaSqm: 111500,
      completionYear: 1991,
      structureTypeEn: 'Perimeter steel tube frame with stainless steel cladding and pyramidal roof',
      usageClass: 'office-financial',
      zoningCode: 'Tower Hamlets / Canary Wharf Enterprise Zone',
      districtEnergyConnected: false,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:One_Canada_Square',
      assessedLandValuePerSqm: 17800,
      pmlPercent: 1.9,
      noiYieldPercent: 5.2,
      titleRight: 'long-leasehold',
      ownerKey: 'canaryWharfFin',
      coOwnerKeys: ['brookfield'],
      devKey: 'brookfield',
      designKey: 'aecom',
      gcKey: 'balfourBeatty',
      amKey: 'brookfield',
      pmKey: 'savills',
      bmKey: 'jll',
      elevOemKey: 'schindler',
      hvacOemKey: 'siemens',
      powerOemKey: 'schneider',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'aviva',
      insurerSecondaryKey: 'intactUk',
      tenants: [
        { key: 'barclays', name: 'Canary Wharf Financial Services Tenants (Barclays Hub)', code: '64191', sector: 'Banking & Financial Services', tier: 'Canary Wharf Cluster' },
        { key: 'hsbc', name: 'HSBC Holdings Regional Operations', code: '64191', sector: 'Global Banking', tier: 'Estate Anchor' },
        { key: 'citigroup', name: 'Citigroup EMEA Operations', code: '64191', sector: 'Investment Banking', tier: 'Estate Anchor' },
      ],
      esg: [
        { scheme: 'BREEAM', rating: 'BREEAM In-Use Very Good', notes: '1991 steel tower upgraded with LED & BEMS optimization.', status: 'hypothesis' },
        { scheme: 'NABERS-UK', rating: 'MEES 2030 EPC B retrofit', notes: 'HVAC electrification & thermal envelope review.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: '100% renewable electricity estate procurement.', status: 'observed' },
      ],
    },
  ],
  'fr-paris-ladefense': [
    {
      buildingId: 'tour-first',
      regionId: 'fr-paris-ladefense',
      overtureBuildingId: 'overture:bldg:fr-idf-ladefense-tourfirst-001',
      nameEn: 'Tour First',
      nameLocal: 'Tour First (La Défense, Courbevoie)',
      address: '1 Place des Saisons, 92400 Courbevoie, France',
      lat: 48.88894,
      lon: 2.25165,
      widthM: 64,
      depthM: 64,
      heightMeters: 231.0,
      floorsAboveGround: 52,
      floorsBelowGround: 3,
      grossFloorAreaSqm: 86000,
      completionYear: 2011,
      structureTypeEn: 'Restructured 1974 three-wing concrete IGH tower extended to 231m',
      usageClass: 'office-igh',
      zoningCode: 'PLU Courbevoie / Paris La Defense IGH',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Tour_First',
      assessedLandValuePerSqm: 14500,
      pmlPercent: 1.4,
      noiYieldPercent: 4.9,
      titleRight: 'freehold-fee-simple',
      ownerKey: 'altarea',
      coOwnerKeys: ['axa'],
      devKey: 'altarea',
      designKey: 'bouygues',
      gcKey: 'bouygues',
      amKey: 'axa',
      pmKey: 'jll',
      bmKey: 'engie',
      elevOemKey: 'kone',
      hvacOemKey: 'engie',
      powerOemKey: 'edf',
      fireOemKey: 'schneider',
      insurerPrimaryKey: 'axa',
      insurerSecondaryKey: 'allianz',
      tenants: [
        { key: 'axa', name: 'AXA Group & Financial Advisory Tenants', code: '6512Z', sector: 'Insurance & Financial Services', tier: 'Multi-Wing IGH' },
        { key: 'veolia', name: 'Environmental & Utility Services Benchmark', code: '3600Z', sector: 'Water & Environmental Services', tier: 'La Defense District' },
      ],
      esg: [
        { scheme: 'HQE', rating: 'HQE Exploitation Tres Bon', notes: 'Structural core reuse avoided demolition embodied carbon.', status: 'observed' },
        { scheme: 'BBC-Effinergie', rating: 'Decret Tertiaire 2030', notes: 'ADEME OPERAT annual consumption reporting active.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'Low-carbon French nuclear/renewable grid + district heating.', status: 'observed' },
      ],
    },
    {
      buildingId: 'tour-majunga',
      regionId: 'fr-paris-ladefense',
      overtureBuildingId: 'overture:bldg:fr-idf-ladefense-tourmajunga-002',
      nameEn: 'Tour Majunga',
      nameLocal: 'Tour Majunga (La Défense, Puteaux)',
      address: '6 Place de la Pyramide, 92800 Puteaux, France',
      lat: 48.88892,
      lon: 2.24392,
      widthM: 48,
      depthM: 58,
      heightMeters: 194.0,
      floorsAboveGround: 45,
      floorsBelowGround: 3,
      grossFloorAreaSqm: 69500,
      completionYear: 2014,
      structureTypeEn: 'High-rise concrete core IGH with bioclimatic outdoor loggias on every floor',
      usageClass: 'office-igh',
      zoningCode: 'PLU Puteaux / Paris La Defense IGH',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Tour_Majunga',
      assessedLandValuePerSqm: 15200,
      pmlPercent: 1.3,
      noiYieldPercent: 4.7,
      titleRight: 'freehold-fee-simple',
      ownerKey: 'amundi',
      coOwnerKeys: ['unibail'],
      devKey: 'unibail',
      designKey: 'eiffage',
      gcKey: 'eiffage',
      amKey: 'amundi',
      pmKey: 'cbre',
      bmKey: 'engie',
      elevOemKey: 'schindler',
      hvacOemKey: 'engie',
      powerOemKey: 'edf',
      fireOemKey: 'schneider',
      insurerPrimaryKey: 'allianz',
      insurerSecondaryKey: 'axa',
      tenants: [
        { key: 'deloitteFr', name: 'Deloitte & Associes', code: '6920Z', sector: 'Audit & Advisory Services', tier: 'Primary Office Anchor' },
        { key: 'axa', name: 'AXA Investment Managers France', code: '6630Z', sector: 'Asset Management', tier: 'Upper Office Floors' },
      ],
      esg: [
        { scheme: 'HQE', rating: 'HQE Passeport Exceptionnel', notes: 'Bioclimatic operable loggias & high-performance triple glazing.', status: 'observed' },
        { scheme: 'BREEAM', rating: 'BREEAM Excellent', notes: 'Decret Tertiaire -40% 2030 trajectory monitored.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'La Defense Enertherm district heating/cooling link.', status: 'observed' },
      ],
      simulatedOverdueLift: true,
    },
    {
      buildingId: 'tour-hekla',
      regionId: 'fr-paris-ladefense',
      overtureBuildingId: 'overture:bldg:fr-idf-ladefense-tourhekla-003',
      nameEn: 'Tour Hekla',
      nameLocal: 'Tour Hekla (La Défense, Puteaux)',
      address: '52 Avenue du General de Gaulle, 92800 Puteaux, France',
      lat: 48.88870,
      lon: 2.23612,
      widthM: 50,
      depthM: 60,
      heightMeters: 220.0,
      floorsAboveGround: 48,
      floorsBelowGround: 5,
      grossFloorAreaSqm: 76000,
      completionYear: 2022,
      structureTypeEn: 'Concrete core IGH with faceted aluminum brise-soleil shading envelope',
      usageClass: 'office-igh',
      zoningCode: 'PLU Puteaux / Rose de Cherbourg IGH',
      districtEnergyConnected: true,
      wikiPk: 'tour-hekla-bim',
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Tour_Hekla',
      assessedLandValuePerSqm: 16100,
      pmlPercent: 1.2,
      noiYieldPercent: 4.6,
      titleRight: 'co-ownership-strata',
      ownerKey: 'amundi',
      coOwnerKeys: ['gecina'],
      devKey: 'amundi',
      designKey: 'vinci',
      gcKey: 'vinci',
      amKey: 'amundi',
      pmKey: 'jll',
      bmKey: 'engie',
      elevOemKey: 'kone',
      hvacOemKey: 'schneider',
      powerOemKey: 'edf',
      fireOemKey: 'schneider',
      insurerPrimaryKey: 'axa',
      insurerSecondaryKey: 'allianz',
      tenants: [
        { key: 'socgen', name: 'Societe Generale La Defense Ecosystem', code: '6419Z', sector: 'Corporate & Investment Banking', tier: 'District Anchor' },
        { key: 'bnpParibas', name: 'BNP Paribas Corporate Services', code: '6419Z', sector: 'Banking & Financial Services', tier: 'District Anchor' },
      ],
      esg: [
        { scheme: 'HQE', rating: 'HQE Exceptionnel + BREEAM Excellent', notes: 'Faceted solar shading reduces cooling peak under RE2020.', status: 'observed' },
        { scheme: 'BBC-Effinergie', rating: 'Effinergie+ / WiredScore Platinum', notes: 'Decret Tertiaire 2030/2040 compliant baseline.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'Smart BEMS occupancy metering across 48 floors.', status: 'observed' },
      ],
    },
  ],
  'sg-singapore-marina': [
    {
      buildingId: 'mbfc-tower-3',
      regionId: 'sg-singapore-marina',
      overtureBuildingId: 'overture:bldg:sg-downtown-mbfc3-001',
      nameEn: 'Marina Bay Financial Centre Tower 3',
      nameLocal: 'MBFC Tower 3 (12 Marina Boulevard)',
      address: '12 Marina Boulevard, Singapore 018982',
      lat: 1.27912,
      lon: 103.85452,
      widthM: 60,
      depthM: 68,
      heightMeters: 245.0,
      floorsAboveGround: 46,
      floorsBelowGround: 2,
      grossFloorAreaSqm: 125000,
      completionYear: 2012,
      structureTypeEn: 'Reinforced concrete core + post-tensioned flat slabs linked to Marina Bay district cooling',
      usageClass: 'office-financial',
      zoningCode: 'URA Downtown Core Commercial (Marina Bay)',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Marina_Bay_Financial_Centre',
      assessedLandValuePerSqm: 26500,
      pmlPercent: 1.1,
      noiYieldPercent: 3.9,
      titleRight: 'reit-trust-beneficiary',
      ownerKey: 'keppelReit',
      coOwnerKeys: ['hongkongLand', 'dbs'],
      devKey: 'keppel',
      designKey: 'aecom',
      gcKey: 'keppel',
      amKey: 'keppel',
      pmKey: 'cbre',
      bmKey: 'jll',
      elevOemKey: 'kone',
      hvacOemKey: 'daikin',
      powerOemKey: 'spGroup',
      fireOemKey: 'siemens',
      insurerPrimaryKey: 'greatEastern',
      insurerSecondaryKey: 'chubb',
      tenants: [
        { key: 'dbs', name: 'DBS Group Holdings Ltd (HQ)', code: '64120', sector: 'Full Commercial Banking', tier: 'Anchor Floors' },
        { key: 'stanchart', name: 'Standard Chartered Marina Bay Hub', code: '64120', sector: 'International Banking', tier: 'Marina Bay Precinct' },
      ],
      esg: [
        { scheme: 'BCA-Green-Mark', rating: 'BCA Green Mark Platinum', notes: 'Connected to SP Group Marina Bay underground district cooling.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'District chilled water kW/RT telemetry tracked under BCA.', status: 'observed' },
      ],
    },
    {
      buildingId: 'capitaspring',
      regionId: 'sg-singapore-marina',
      overtureBuildingId: 'overture:bldg:sg-downtown-capitaspring-002',
      nameEn: 'CapitaSpring',
      nameLocal: 'CapitaSpring (88 Market Street)',
      address: '88 Market Street, Singapore 048948',
      lat: 1.28424,
      lon: 103.85012,
      widthM: 52,
      depthM: 56,
      heightMeters: 280.0,
      floorsAboveGround: 51,
      floorsBelowGround: 1,
      grossFloorAreaSqm: 93000,
      completionYear: 2021,
      structureTypeEn: 'Composite steel-concrete tower with mid-tower Green Oasis biophilic void (17F-20F)',
      usageClass: 'mixed-use-office-serviced-residence',
      zoningCode: 'URA Downtown Core Commercial (Raffles Place)',
      districtEnergyConnected: true,
      wikiPk: 'capitaspring-bim',
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:CapitaSpring',
      assessedLandValuePerSqm: 29200,
      pmlPercent: 1.0,
      noiYieldPercent: 3.8,
      titleRight: 'co-ownership-strata',
      ownerKey: 'capitalandInv',
      coOwnerKeys: ['capitalandReit', 'mitsubishiEstate'],
      devKey: 'capitalandInv',
      designKey: 'aecom',
      gcKey: 'keppel',
      amKey: 'capitalandInv',
      pmKey: 'capitalandInv',
      bmKey: 'jll',
      elevOemKey: 'schindler',
      hvacOemKey: 'daikin',
      powerOemKey: 'spGroup',
      fireOemKey: 'siemens',
      insurerPrimaryKey: 'greatEastern',
      insurerSecondaryKey: 'aig',
      tenants: [
        { key: 'capitalandInv', name: 'CapitaLand Integrated Commercial Workspace', code: '68103', sector: 'Real Estate Investment & Management', tier: 'Office & Serviced Residence' },
        { key: 'ocbc', name: 'Raffles Place Banking & Financial Ecosystem', code: '64120', sector: 'Banking & Financial Services', tier: 'CBD Core' },
      ],
      esg: [
        { scheme: 'BCA-Green-Mark', rating: 'BCA Green Mark Platinum', notes: '80,000+ plants across 17F-20F Green Oasis & 51F sky garden.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'High-efficiency chilled-water loop + rooftop solar.', status: 'observed' },
      ],
      simulatedOverdueLift: true,
    },
    {
      buildingId: 'guoco-tower',
      regionId: 'sg-singapore-marina',
      overtureBuildingId: 'overture:bldg:sg-downtown-guocotower-003',
      nameEn: 'Guoco Tower',
      nameLocal: 'Guoco Tower (1 Wallich Street)',
      address: '1 Wallich Street, Singapore 078881',
      lat: 1.27670,
      lon: 103.84590,
      widthM: 58,
      depthM: 64,
      heightMeters: 290.0,
      floorsAboveGround: 64,
      floorsBelowGround: 2,
      grossFloorAreaSqm: 158000,
      completionYear: 2016,
      structureTypeEn: 'Tallest Singapore reinforced-concrete/composite mixed-use tower integrated above Tanjong Pagar MRT',
      usageClass: 'mixed-use-office-hotel-residential-transit',
      zoningCode: 'URA Downtown Core Commercial (Tanjong Pagar)',
      districtEnergyConnected: false,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Guoco_Tower',
      assessedLandValuePerSqm: 24800,
      pmlPercent: 1.1,
      noiYieldPercent: 4.1,
      titleRight: 'long-leasehold',
      ownerKey: 'guoline',
      coOwnerKeys: ['cityDev'],
      devKey: 'guoline',
      designKey: 'aecom',
      gcKey: 'keppel',
      amKey: 'guoline',
      pmKey: 'cbre',
      bmKey: 'jll',
      elevOemKey: 'otis',
      hvacOemKey: 'daikin',
      powerOemKey: 'spGroup',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'greatEastern',
      insurerSecondaryKey: 'chubb',
      tenants: [
        { key: 'guoline', name: 'Guoline Group Commercial Management', code: '68103', sector: 'Real Estate & Corporate Management', tier: 'Office Tower' },
        { key: 'uob', name: 'Tanjong Pagar Commercial Banking Corridor', code: '64120', sector: 'Financial Services', tier: 'Downtown Core' },
      ],
      esg: [
        { scheme: 'BCA-Green-Mark', rating: 'BCA Green Mark Platinum', notes: 'Direct Tanjong Pagar MRT integration & urban park canopy.', status: 'observed' },
        { scheme: 'LEED', rating: 'LEED Platinum CS', notes: 'High-efficiency tropical HVAC + low-E curtain wall.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'BCA mandatory energy audit & chiller plant monitoring.', status: 'observed' },
      ],
    },
  ],
  'au-sydney-cbd': [
    {
      buildingId: 'salesforce-tower-sydney',
      regionId: 'au-sydney-cbd',
      overtureBuildingId: 'overture:bldg:au-nsw-sydney-salesforce-001',
      nameEn: 'Salesforce Tower Sydney',
      nameLocal: 'Salesforce Tower (180 George St, Circular Quay)',
      address: '180 George Street, Sydney NSW 2000, Australia',
      lat: -33.86220,
      lon: 151.20892,
      widthM: 48,
      depthM: 54,
      heightMeters: 263.1,
      floorsAboveGround: 55,
      floorsBelowGround: 4,
      grossFloorAreaSqm: 63000,
      completionYear: 2022,
      structureTypeEn: 'High-strength concrete core with composite steel floor plates and perimeter sun-shading fins',
      usageClass: 'office-commercial',
      zoningCode: 'Sydney LEP B8 Metropolitan Centre (Circular Quay)',
      districtEnergyConnected: false,
      wikiPk: 'salesforce-tower-sydney-bim',
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Salesforce_Tower_(Sydney)',
      assessedLandValuePerSqm: 23500,
      pmlPercent: 1.5,
      noiYieldPercent: 5.1,
      titleRight: 'co-ownership-strata',
      ownerKey: 'lendlease',
      coOwnerKeys: ['mitsubishiEstate'],
      devKey: 'lendlease',
      designKey: 'aecom',
      gcKey: 'lendlease',
      amKey: 'lendlease',
      pmKey: 'jll',
      bmKey: 'cbre',
      elevOemKey: 'kone',
      hvacOemKey: 'siemens',
      powerOemKey: 'schneider',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'qbe',
      insurerSecondaryKey: 'iag',
      tenants: [
        { key: 'salesforce', name: 'Salesforce, Inc. ANZ HQ', code: '5420', sector: 'Cloud Software & Enterprise SaaS', tier: 'Anchor Skyrise Floors' },
        { key: 'macquarie', name: 'Circular Quay Financial Advisory Tenants', code: '6240', sector: 'Financial & Investment Services', tier: 'Mid-Rise Floors' },
      ],
      esg: [
        { scheme: 'NABERS-AU', rating: 'NABERS 6-Star Energy target', notes: 'All-electric operational design powered by 100% renewables.', status: 'observed' },
        { scheme: 'Green-Star-AU', rating: '6-Star Green Star Design & As-Built', notes: 'Low-carbon concrete & circular construction benchmarking.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'Zero on-site fossil fuel combustion target.', status: 'observed' },
      ],
    },
    {
      buildingId: 'crown-sydney-barangaroo',
      regionId: 'au-sydney-cbd',
      overtureBuildingId: 'overture:bldg:au-nsw-sydney-crownbarangaroo-002',
      nameEn: 'Crown Sydney (One Barangaroo)',
      nameLocal: 'Crown Sydney, One Barangaroo Avenue',
      address: '1 Barangaroo Avenue, Barangaroo NSW 2000, Australia',
      lat: -33.86324,
      lon: 151.20130,
      widthM: 52,
      depthM: 52,
      heightMeters: 271.3,
      floorsAboveGround: 75,
      floorsBelowGround: 3,
      grossFloorAreaSqm: 139000,
      completionYear: 2020,
      structureTypeEn: 'Twisting three-petal reinforced concrete core + perimeter diagrid glazing on Sydney Harbour',
      usageClass: 'mixed-use-hotel-residential',
      zoningCode: 'NSW State Significant Precinct (Barangaroo South)',
      districtEnergyConnected: true,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Crown_Sydney',
      assessedLandValuePerSqm: 25100,
      pmlPercent: 1.7,
      noiYieldPercent: 5.4,
      titleRight: 'long-leasehold',
      ownerKey: 'crownResorts',
      coOwnerKeys: ['blackstone'],
      devKey: 'crownResorts',
      designKey: 'aecom',
      gcKey: 'lendlease',
      amKey: 'blackstone',
      pmKey: 'cbre',
      bmKey: 'jll',
      elevOemKey: 'schindler',
      hvacOemKey: 'carrier',
      powerOemKey: 'schneider',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'suncorp',
      insurerSecondaryKey: 'qbe',
      tenants: [
        { key: 'crownResorts', name: 'Crown Resorts Hospitality & Residences', code: '4400', sector: 'Hospitality & Accommodation', tier: 'Podium & Tower' },
        { key: 'cba', name: 'Barangaroo South Commercial Precinct Anchor', code: '6221', sector: 'Banking', tier: 'Barangaroo Precinct' },
      ],
      esg: [
        { scheme: 'NABERS-AU', rating: 'NABERS 5-Star Hotel/Water benchmark', notes: 'Connected to Barangaroo harbour-water district cooling plant.', status: 'hypothesis' },
        { scheme: 'Green-Star-AU', rating: 'Barangaroo Climate Positive Precinct', notes: 'Harbour heat-rejection + bushfire smoke HEPA HVAC mode.', status: 'observed' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'District chilled water & recycled water integration.', status: 'observed' },
      ],
      simulatedOverdueLift: true,
    },
    {
      buildingId: 'chifley-tower',
      regionId: 'au-sydney-cbd',
      overtureBuildingId: 'overture:bldg:au-nsw-sydney-chifleytower-003',
      nameEn: 'Chifley Tower',
      nameLocal: 'Chifley Tower (2 Chifley Square)',
      address: '2 Chifley Square, Sydney NSW 2000, Australia',
      lat: -33.86574,
      lon: 151.21164,
      widthM: 54,
      depthM: 58,
      heightMeters: 244.0,
      floorsAboveGround: 53,
      floorsBelowGround: 4,
      grossFloorAreaSqm: 78000,
      completionYear: 1992,
      structureTypeEn: 'Structural steel frame with granite/glass facade and 400-tonne rooftop Tuned Mass Damper (TMD)',
      usageClass: 'office-retail-financial',
      zoningCode: 'Sydney LEP B8 Metropolitan Centre (Chifley Square)',
      districtEnergyConnected: false,
      photoUrl: 'https://commons.wikimedia.org/wiki/Category:Chifley_Tower',
      assessedLandValuePerSqm: 22900,
      pmlPercent: 1.6,
      noiYieldPercent: 5.3,
      titleRight: 'reit-trust-beneficiary',
      ownerKey: 'charterHall',
      coOwnerKeys: ['dexus', 'gpt'],
      devKey: 'mirvac',
      designKey: 'aecom',
      gcKey: 'lendlease',
      amKey: 'charterHall',
      pmKey: 'charterHall',
      bmKey: 'jll',
      elevOemKey: 'otis',
      hvacOemKey: 'trane',
      powerOemKey: 'schneider',
      fireOemKey: 'honeywell',
      insurerPrimaryKey: 'iag',
      insurerSecondaryKey: 'qbe',
      tenants: [
        { key: 'ubs', name: 'UBS Group AG Sydney Office', code: '6240', sector: 'Investment Banking & Wealth Management', tier: 'High-Rise Financial Floors' },
        { key: 'charterHall', name: 'Chifley Square Institutional Real Estate Hub', code: '6712', sector: 'Commercial Property Management', tier: 'Office & Retail Plaza' },
      ],
      esg: [
        { scheme: 'NABERS-AU', rating: 'NABERS 5.5-Star Energy (retrofitted)', notes: 'Chiller upgrade, BEMS tuning & 100% renewable electricity.', status: 'observed' },
        { scheme: 'Green-Star-AU', rating: 'Green Star Performance 5-Star', notes: '1992 steel frame retention + Chifley South precinct integration.', status: 'hypothesis' },
        { scheme: 'GHG-Scope123', rating: 'Scope 1/2/3 schema enabled', notes: 'BEEC mandatory disclosure & net-zero electrification pathway.', status: 'observed' },
      ],
    },
  ],
};

function industrySchemeFor(regionId: GlobalInternationalRegionId): GlobalTenantAnchor['industryCodeScheme'] {
  if (regionId === 'us-nyc-midtown') return 'NAICS';
  if (regionId === 'gb-london-city') return 'UK-SIC';
  if (regionId === 'fr-paris-ladefense') return 'NAF';
  if (regionId === 'sg-singapore-marina') return 'SSIC';
  return 'ANZSIC';
}

function buildStoreySlices(spec: BuildingSpec): BuildingStoreySlice[] {
  const plate = Math.round(spec.grossFloorAreaSqm / Math.max(1, spec.floorsAboveGround + spec.floorsBelowGround));
  const h = spec.heightMeters;
  const podiumF = Math.min(8, Math.max(3, Math.round(spec.floorsAboveGround * 0.12)));
  const mechF = Math.min(3, Math.max(1, Math.round(spec.floorsAboveGround * 0.05)));
  const towerF = Math.max(1, spec.floorsAboveGround - podiumF - mechF - 1);
  const podiumH = round(h * 0.15, 1);
  const mechH = round(h * 0.22, 1);
  const towerH = round(h * 0.93, 1);
  return [
    { sliceId: 'basement', labelJa: `地下 B${spec.floorsBelowGround}F-B1F`, labelEn: `B${spec.floorsBelowGround}-B1 Basement & Substructure`, floorRange: `B${spec.floorsBelowGround}-B1`, floorCount: spec.floorsBelowGround, elevationMinM: -spec.floorsBelowGround * 5, elevationMaxM: 0, tierKind: 'underground', estimatedFloorPlateSqm: Math.round(plate * 1.15), curtainWallWwrPct: null, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
    { sliceId: 'podium', labelJa: `低層ポディウム 1F-${podiumF}F`, labelEn: `1F-${podiumF}F Podium & Lobby`, floorRange: `1F-${podiumF}F`, floorCount: podiumF, elevationMinM: 0, elevationMaxM: podiumH, tierKind: 'podium-retail', estimatedFloorPlateSqm: Math.round(plate * 1.08), curtainWallWwrPct: 58, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
    { sliceId: 'mechanical-transfer', labelJa: `機械・転換階`, labelEn: `Mechanical & Transfer Tier`, floorRange: `${podiumF + 1}F-${podiumF + mechF}F`, floorCount: mechF, elevationMinM: podiumH, elevationMaxM: mechH, tierKind: 'mechanical-transfer', estimatedFloorPlateSqm: Math.round(plate * 0.92), curtainWallWwrPct: 22, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
    { sliceId: 'tower', labelJa: `高層タワー基準階`, labelEn: `${podiumF + mechF + 1}F-${spec.floorsAboveGround - 1}F Tower Floors`, floorRange: `${podiumF + mechF + 1}F-${spec.floorsAboveGround - 1}F`, floorCount: towerF, elevationMinM: mechH, elevationMaxM: towerH, tierKind: 'office-tower', estimatedFloorPlateSqm: plate, curtainWallWwrPct: 68, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
    { sliceId: 'rooftop', labelJa: `最上階・屋上機械室`, labelEn: `${spec.floorsAboveGround}F Crown & Rooftop Mechanical`, floorRange: `${spec.floorsAboveGround}F-RF`, floorCount: 1, elevationMinM: towerH, elevationMaxM: h, tierKind: 'rooftop-mech', estimatedFloorPlateSqm: Math.round(plate * 0.72), curtainWallWwrPct: 35, epistemicStatus: 'hypothesis', observedPromotionForbidden: true },
  ];
}

function buildPhotoBimElements(spec: BuildingSpec): PhotoReconstructedBimElement[] {
  const m = MURAKUMO_PHASE7_NOTES[spec.buildingId];
  const baseHyp = {
    visibilityTier: 'hypothesis-public' as const,
    epistemicStatus: 'hypothesis' as const,
    observedPromotionForbidden: true,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    verdictProhibited: true as const,
    promptSha256: PHASE7_MURAKUMO_BIM_PROMPT_SHA256,
    sourcePhotoLicenseVerified: true,
    commercialOk: true,
  };
  return [
    {
      elementId: `${spec.buildingId}:envelope-observed`,
      buildingId: spec.buildingId,
      ifcClass: 'IfcBuilding',
      brickClass: 'brick:Building',
      labelJa: `${spec.nameEn} 外形基準エンベロープ`,
      labelEn: `${spec.nameEn} public-record envelope`,
      summary: `${spec.widthM}m x ${spec.depthM}m footprint, ${spec.heightMeters}m, ${spec.floorsAboveGround}F/B${spec.floorsBelowGround}F, GFA ${spec.grossFloorAreaSqm.toLocaleString('en-US')} sqm (${spec.completionYear}).`,
      visibilityTier: 'observed-public',
      epistemicStatus: 'public-record',
      observedPromotionForbidden: false,
      confidence: 1.0,
      falsifiers: [],
      sourcePhotoLicenseVerified: true,
      commercialOk: true,
      metrics: { heightMeters: spec.heightMeters, floorsAboveGround: spec.floorsAboveGround, floorsBelowGround: spec.floorsBelowGround, grossFloorAreaSqm: spec.grossFloorAreaSqm, completionYear: spec.completionYear },
    },
    { elementId: `${spec.buildingId}:slice-basement`, buildingId: spec.buildingId, ifcClass: 'IfcBuildingStorey', brickClass: 'brick:Basement', labelJa: '地下階スライス [hypothesis]', labelEn: 'Basement levels parametric slice [hypothesis]', summary: 'Underground foundation, sump and utility volume inferred from public floor counts and regional flood zone context.', confidence: 0.61, falsifiers: m.falsifiers.basement, ...baseHyp },
    { elementId: `${spec.buildingId}:slice-podium`, buildingId: spec.buildingId, ifcClass: 'IfcBuildingStorey', brickClass: 'brick:Floor', labelJa: 'ポディウム階 [hypothesis]', labelEn: 'Podium & lobby parametric slice [hypothesis]', summary: 'Street-level podium volume inferred from commercial-ok exterior elevation photography.', confidence: 0.76, falsifiers: m.falsifiers.podium, ...baseHyp },
    { elementId: `${spec.buildingId}:slice-mechanical-transfer`, buildingId: spec.buildingId, ifcClass: 'IfcSlab', brickClass: 'brick:Mechanical_Room', labelJa: '機械・構造転換階 [hypothesis]', labelEn: 'Mechanical & transfer slab tier [hypothesis]', summary: 'Intermediate structural transfer and louver floor band inferred from facade rhythm.', confidence: 0.59, falsifiers: m.falsifiers.mechanicalTransfer, ...baseHyp },
    { elementId: `${spec.buildingId}:slice-office-tower`, buildingId: spec.buildingId, ifcClass: 'IfcBuildingStorey', brickClass: 'brick:Office', labelJa: '高層基準階グリッド [hypothesis]', labelEn: 'High-rise tower typical floor plate [hypothesis]', summary: 'Tower structural grid and floor plate inferred from public GFA and elevation bays.', confidence: 0.73, falsifiers: m.falsifiers.officeTower, ...baseHyp },
    { elementId: `${spec.buildingId}:curtain-wall-wwr`, buildingId: spec.buildingId, ifcClass: 'IfcCurtainWall', brickClass: 'brick:Building_Envelope', labelJa: 'カーテンウォール WWR [hypothesis]', labelEn: 'Curtain-wall glazing ratio [hypothesis]', summary: 'Estimated window-to-wall ratio and thermal spandrel depth from exterior photography.', confidence: 0.74, falsifiers: m.falsifiers.curtainWallWwr, ...baseHyp },
    { elementId: `${spec.buildingId}:core-ev-ps-eps`, buildingId: spec.buildingId, ifcClass: 'IfcSpace', brickClass: 'brick:Core', labelJa: '中央コア・昇降機・設備シャフト [hypothesis]', labelEn: 'Central lift & MEP vertical core [hypothesis]', summary: 'Parametric lift core and pressurized stair enclosure footprint.', confidence: 0.56, falsifiers: m.falsifiers.coreShafts, ...baseHyp },
    { elementId: `${spec.buildingId}:rooftop-mech`, buildingId: spec.buildingId, ifcClass: 'IfcRoofEquipment', brickClass: 'brick:Rooftop_Unit', labelJa: '屋上機械・避雷・制振設備 [hypothesis]', labelEn: 'Rooftop mechanical penthouse & lightning/damping [hypothesis]', summary: 'Rooftop cooling, damper, mast, and detention tank envelope inferred from aerial geometry.', confidence: 0.62, falsifiers: m.falsifiers.rooftop, ...baseHyp },
  ];
}

function buildEquipmentAssets(spec: BuildingSpec, statutes: readonly GlobalBuildingStatuteEntry[]): GlobalEquipmentAsset[] {
  const bSafety = statutes.find((s) => s.domainScope === 'building-safety')?.statuteId ?? statutes[0]!.statuteId;
  const fire = statutes.find((s) => s.domainScope === 'fire')?.statuteId ?? statutes[0]!.statuteId;
  const esg = statutes.find((s) => s.domainScope === 'carbon-esg')?.statuteId ?? statutes[0]!.statuteId;
  return [
    { assetId: `${spec.buildingId}-ev-high`, buildingId: spec.buildingId, labelEn: 'High-Rise Express Lift Bank', labelLocal: 'Express Elevator Bank', category: 'elevator', brickClass: 'brick:Elevator', unspscCode: '24101601', manufacturer: GLOBAL_CORPS[spec.elevOemKey]!, floorLocation: `Core 1F-${spec.floorsAboveGround}F`, usefulLifeYears: 25, ...(spec.simulatedOverdueLift ? { activeRecallNoticeId: `GLOBAL-LIFT-CHECK-2026-${spec.buildingId.slice(0, 6).toUpperCase()}` } : {}), localStatutoryCodeRef: bSafety, nextInspectionDueIso: spec.simulatedOverdueLift ? '2026-12-10' : '2027-06-30', inspectionOverdue: Boolean(spec.simulatedOverdueLift), epistemicStatus: 'hypothesis' },
    { assetId: `${spec.buildingId}-hvac-chiller`, buildingId: spec.buildingId, labelEn: 'Primary HVAC Chiller & Air-Handling Plant', labelLocal: 'Central Chiller Plant', category: 'hvac-chiller', brickClass: 'brick:Chiller', unspscCode: '40101800', manufacturer: GLOBAL_CORPS[spec.hvacOemKey]!, floorLocation: 'Mechanical Tier / RF', usefulLifeYears: 20, localStatutoryCodeRef: esg, nextInspectionDueIso: '2027-05-31', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
    { assetId: `${spec.buildingId}-power-substation`, buildingId: spec.buildingId, labelEn: 'High-Voltage Switchgear & Substation', labelLocal: 'Primary Electrical Substation', category: 'cubicle-power', brickClass: 'brick:Electrical_Substation', unspscCode: '39121100', manufacturer: GLOBAL_CORPS[spec.powerOemKey]!, floorLocation: 'B1F-B2F', usefulLifeYears: 25, localStatutoryCodeRef: bSafety, nextInspectionDueIso: '2027-07-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
    { assetId: `${spec.buildingId}-backup-gen`, buildingId: spec.buildingId, labelEn: 'Emergency Standby Generator (48h BCP)', labelLocal: 'BCP Standby Generator', category: 'backup-generator', brickClass: 'brick:Emergency_Generator', unspscCode: '26111604', manufacturer: GLOBAL_CORPS[spec.powerOemKey]!, floorLocation: 'Mechanical Level', usefulLifeYears: 25, backupFuelHours: 48, localStatutoryCodeRef: fire, nextInspectionDueIso: '2027-06-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
    { assetId: `${spec.buildingId}-fire-suppression`, buildingId: spec.buildingId, labelEn: 'High-Rise Sprinkler & Fire Detection Panel', labelLocal: 'Fire Suppression & Alarm', category: 'fire-suppression', brickClass: 'brick:Fire_Safety_System', unspscCode: '46191600', manufacturer: GLOBAL_CORPS[spec.fireOemKey]!, floorLocation: 'All Floors', usefulLifeYears: 20, localStatutoryCodeRef: fire, nextInspectionDueIso: '2027-04-30', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
    { assetId: `${spec.buildingId}-water-pump`, buildingId: spec.buildingId, labelEn: 'Booster & Flood Sump Pump Assembly', labelLocal: 'Domestic & Sump Pumps', category: 'water-pump', brickClass: 'brick:Water_Pump', unspscCode: '40151500', manufacturer: GLOBAL_CORPS[spec.hvacOemKey]!, floorLocation: 'Lowest Basement', usefulLifeYears: 15, localStatutoryCodeRef: bSafety, nextInspectionDueIso: '2027-05-15', inspectionOverdue: false, epistemicStatus: 'hypothesis' },
  ];
}

function buildContracts(spec: BuildingSpec): BuildingContractRecord[] {
  const bId = spec.buildingId;
  return [
    {
      contractId: `${bId}:ctr-lease-public-summary`,
      buildingId: bId,
      labelJa: `${spec.nameEn} Commercial Lease Framework (public summary)`,
      form: 'fixed-term-lease',
      visibilityTier: 'observed-public',
      publicSummaryOnly: true,
      termBandSummary: `Public institutional lease summary under ${spec.regionId} commercial property law.`,
      containsRawContractText: false,
    },
    {
      contractId: `${bId}:ctr-fm-sla-band`,
      buildingId: bId,
      labelJa: `${spec.nameEn} Integrated FM / Lift SLA Band [hypothesis]`,
      form: 'fm-full-maintenance',
      visibilityTier: 'hypothesis-public',
      publicSummaryOnly: true,
      forceMajeureRentRelief: true,
      maintenanceSlaHours: 4,
      termBandSummary: 'Grade-A international tower FM SLA benchmark (4h critical MEP/lift response; statutory compliance retained).',
      falsifiers: ['Executed FM schedule specifies different response SLA or excludes critical lift coverage'],
      containsRawContractText: false,
    },
    {
      contractId: `${bId}:ctr-ppa-green-energy`,
      buildingId: bId,
      labelJa: `${spec.nameEn} Green Power PPA / District Thermal Supply [hypothesis]`,
      form: 'ppa-energy',
      visibilityTier: 'hypothesis-public',
      publicSummaryOnly: true,
      termBandSummary: 'Renewable PPA / district cooling thermal supply structure supporting statutory carbon caps.',
      falsifiers: ['Verified utility invoices show grid-standard tariff without renewable PPA or district cooling'],
      containsRawContractText: false,
    },
    {
      contractId: `${bId}:ctr-private-e2ee-lease-vault`,
      buildingId: bId,
      labelJa: `${spec.nameEn} Individual Lease & Debt Vault (Tier 3 E2EE Slot)`,
      form: 'ordinary-lease',
      visibilityTier: 'private-e2ee',
      publicSummaryOnly: true,
      privatePackCid: `snapshot-v2-private-packs:${spec.regionId}:${bId}:leases-v1`,
      dekKeyRef: `kagitaba://building/${spec.regionId}/${bId}/contracts/lease-vault-dek`,
      forceMajeureRentRelief: true,
      maintenanceSlaHours: 4,
      termBandSummary: 'Metadata-only Tier 3 E2EE slot; encrypted contracts and DEK remain strictly off public plane.',
      containsRawContractText: false,
    },
    {
      contractId: `${bId}:ctr-private-e2ee-mep-sla`,
      buildingId: bId,
      labelJa: `${spec.nameEn} Lift & BEMS Maintenance Schedules (Tier 3 E2EE Slot)`,
      form: 'pog-maintenance',
      visibilityTier: 'private-e2ee',
      publicSummaryOnly: true,
      privatePackCid: `snapshot-v2-private-packs:${spec.regionId}:${bId}:mep-sla-v1`,
      dekKeyRef: `kagitaba://building/${spec.regionId}/${bId}/contracts/mep-sla-dek`,
      maintenanceSlaHours: 2,
      termBandSummary: 'Metadata-only Tier 3 E2EE slot for lift OEM maintenance & BEMS schedules.',
      containsRawContractText: false,
    },
  ];
}

function buildInsurancePolicies(spec: BuildingSpec): GlobalInsuranceRecord[] {
  const ins1 = GLOBAL_CORPS[spec.insurerPrimaryKey]!;
  const ins2 = GLOBAL_CORPS[spec.insurerSecondaryKey]!;
  return [
    { policyId: `${spec.buildingId}:pol-all-risk`, buildingId: spec.buildingId, labelEn: 'Commercial Property All-Risk & Flood', kind: 'fire-all-risk', visibilityTier: 'hypothesis-public', insurer: ins1, excludesUninspectedEquipment: true, pmlPercent: spec.pmlPercent, coversFlood: true, coversBusinessInterruption: false, hazardNoteEn: `Regional flood/wind/fire property cover referencing ${spec.regionId} hazard framework.` },
    { policyId: `${spec.buildingId}:pol-bi`, buildingId: spec.buildingId, labelEn: 'Business Interruption & Loss of Rent (BI)', kind: 'business-interruption', visibilityTier: 'hypothesis-public', insurer: ins2, excludesUninspectedEquipment: true, coversFlood: true, coversBusinessInterruption: true, hazardNoteEn: 'Covers rent abatement & operational outage following covered utility/flood loss.' },
    { policyId: `${spec.buildingId}:pol-liability-lift`, buildingId: spec.buildingId, labelEn: 'Public & Lift Liability (Statutory Compliance Linked)', kind: 'elevator-liability', visibilityTier: 'hypothesis-public', insurer: ins1, excludesUninspectedEquipment: true, coversFlood: false, coversBusinessInterruption: false, hazardNoteEn: 'Overdue statutory lift or fire safety certification triggers exclusion review.' },
    { policyId: `${spec.buildingId}:pol-car-ear`, buildingId: spec.buildingId, labelEn: 'Net-Zero Retrofit CAR/EAR & Cyber BEMS/OT', kind: 'car-ear-construction', visibilityTier: 'hypothesis-public', insurer: ins2, excludesUninspectedEquipment: false, coversFlood: true, coversBusinessInterruption: true, hazardNoteEn: 'Covers retrofit CAPEX works and smart-building OT/BEMS cyber resilience.' },
  ];
}

function buildGlobalBuildingRecord(spec: BuildingSpec): GlobalBuildingRecord {
  const region = getGlobalRegionDescriptor(spec.regionId)!;
  const statutes = REGIONAL_STATUTES[spec.regionId];
  const footprint = rectPolygon(spec.lon, spec.lat, spec.widthM, spec.depthM, 12);
  const buildingRid = rid(`global-bldg-${spec.buildingId}`);
  const photoSources: BuildingPhotoSourceRef[] = [
    {
      photoRefId: `${spec.buildingId}-photo-commons`,
      title: `${spec.nameEn} exterior elevation (commercial-ok metadata reference)`,
      license: 'CC BY-SA 4.0 (metadata reference only; fullTextBytesHeld=0)',
      sourceUrl: spec.photoUrl,
      captureYear: 2024,
      elevationSide: 'corner',
      sourcePhotoLicenseVerified: true,
      commercialOk: true,
      piiRedacted: true,
    },
  ];
  const bimStoreys = buildStoreySlices(spec);
  const bimElements = buildPhotoBimElements(spec);
  const equipmentAssets = buildEquipmentAssets(spec, statutes);
  const aecSupplyChain: GlobalAecSupplyChainEntry[] = [
    { entryId: `${spec.buildingId}-dev`, role: 'developer', organization: GLOBAL_CORPS[spec.devKey]!, milestoneYear: spec.completionYear, scopeSummary: 'Primary institutional development sponsor', epistemicStatus: 'public-record' },
    { entryId: `${spec.buildingId}-design`, role: 'architect-design', organization: GLOBAL_CORPS[spec.designKey]!, milestoneYear: spec.completionYear, scopeSummary: 'Structural / engineering design delivery', epistemicStatus: 'public-record' },
    { entryId: `${spec.buildingId}-gc`, role: 'general-contractor', organization: GLOBAL_CORPS[spec.gcKey]!, milestoneYear: spec.completionYear, scopeSummary: 'Main tower construction / delivery', epistemicStatus: 'public-record' },
  ];
  const ownerEntity = GLOBAL_CORPS[spec.ownerKey]!;
  const ownershipValuation: GlobalOwnershipValuation = {
    buildingId: spec.buildingId,
    regionId: spec.regionId,
    ownerKind: spec.titleRight === 'public-authority-ground-lease' ? 'public-authority' : 'corporate-nta',
    ownerEntity,
    ownerDisplayLabel: ownerEntity.legalName,
    ...(spec.coOwnerKeys ? {
      coOwners: spec.coOwnerKeys.map((k) => ({ entity: GLOBAL_CORPS[k]!, roleLabel: 'Institutional co-owner / stakeholder' })),
    } : {}),
    containsNaturalPersonPii: false,
    currency: region.currency,
    assessedLandValuePerSqm: spec.assessedLandValuePerSqm,
    valuationRefYear: 2026,
    landRegistrySource: region.landRegistry,
    pmlPercent: spec.pmlPercent,
    noiYieldPercent: spec.noiYieldPercent,
    valuationBasisStatus: 'hypothesis',
    titleRight: spec.titleRight,
  };
  const propertyManagement: GlobalPropertyManagementParty[] = [
    { partyId: `${spec.buildingId}-am`, role: 'AM', organization: GLOBAL_CORPS[spec.amKey]!, scopeSummary: 'Asset management & capital strategy', epistemicStatus: 'observed' },
    { partyId: `${spec.buildingId}-pm`, role: 'PM', organization: GLOBAL_CORPS[spec.pmKey]!, scopeSummary: 'Property management & leasing', epistemicStatus: 'hypothesis' },
    { partyId: `${spec.buildingId}-bm`, role: 'BM', organization: GLOBAL_CORPS[spec.bmKey]!, scopeSummary: 'Facility & engineering operations', epistemicStatus: 'hypothesis' },
    { partyId: `${spec.buildingId}-elev-maint`, role: 'elevator-maintenance', organization: GLOBAL_CORPS[spec.elevOemKey]!, scopeSummary: 'Lift statutory inspection & maintenance', epistemicStatus: 'hypothesis' },
  ];
  const statutoryInspections: GlobalStatutoryInspectionRecord[] = [
    { inspectionId: `${spec.buildingId}:insp-structure`, statuteId: statutes[0]!.statuteId, provisionRef: statutes[0]!.relevantProvisions, labelEn: `${statutes[0]!.title} Periodic Envelope/Structure Check`, frequencyLabel: 'Statutory multi-year cycle', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${spec.buildingId}:insp-fire`, statuteId: statutes[1]!.statuteId, provisionRef: statutes[1]!.relevantProvisions, labelEn: `${statutes[1]!.title} Annual Fire Safety Inspection`, frequencyLabel: 'Annual', statusLabel: 'scheduled', epistemicStatus: 'observed' },
    { inspectionId: `${spec.buildingId}:insp-lift`, statuteId: statutes[0]!.statuteId, provisionRef: 'Mandatory vertical transport examination', labelEn: 'High-Rise Lift Statutory Examination', frequencyLabel: 'Semi-annual / Annual', statusLabel: spec.simulatedOverdueLift ? 'overdue-simulated-check' : 'due-soon', epistemicStatus: spec.simulatedOverdueLift ? 'hypothesis' : 'observed' },
    { inspectionId: `${spec.buildingId}:insp-carbon`, statuteId: statutes[2]!.statuteId, provisionRef: statutes[2]!.relevantProvisions, labelEn: `${statutes[2]!.title} Carbon/Energy Compliance Filing`, frequencyLabel: 'Annual disclosure', statusLabel: 'scheduled', epistemicStatus: 'observed' },
  ];
  const scheme = industrySchemeFor(spec.regionId);
  const tenantAnchors: GlobalTenantAnchor[] = spec.tenants.map((t, idx) => ({
    tenantId: `${spec.buildingId}-tenant-${idx + 1}`,
    ...(t.key ? { organization: GLOBAL_CORPS[t.key]! } : {}),
    displayName: t.name,
    industryCodeScheme: scheme,
    industryCode: t.code,
    sectorLabel: t.sector,
    floorTier: t.tier,
    epistemicStatus: 'public-record',
  }));
  const contracts = buildContracts(spec);
  const insurancePolicies = buildInsurancePolicies(spec);
  const esgCertifications: GlobalEsgCertification[] = spec.esg.map((e, idx) => ({
    certId: `${spec.buildingId}-esg-${idx + 1}`,
    scheme: e.scheme,
    ratingOrStage: e.rating,
    referenceYear: 2026,
    notes: e.notes,
    epistemicStatus: e.status,
  }));

  // Build 8-hop unified 9-domain lifecycle graph
  const nodes: BuildingLifecycleGraphNode[] = [];
  const edges: BuildingLifecycleGraphEdge[] = [];
  let eSeq = 0;
  const addEdge = (fromRid: string, toRid: string, linkType: string, relationKind: string, labelJa: string, epistemicStatus: 'observed' | 'hypothesis' = 'observed') => {
    eSeq += 1;
    edges.push({
      id: `${spec.buildingId}-e${String(eSeq).padStart(3, '0')}`,
      fromRid,
      toRid,
      linkType,
      relationKind,
      labelJa,
      epistemicStatus,
      sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts',
    });
  };

  nodes.push({
    rid: buildingRid,
    domain: 'bim-structure',
    kotobaType: ':sekai-bim/GlobalBuilding',
    labelJa: spec.nameLocal,
    labelEn: spec.nameEn,
    summary: `${spec.address} / ${spec.floorsAboveGround}F/B${spec.floorsBelowGround}F / ${spec.heightMeters}m / ${spec.completionYear}`,
    visibilityTier: 'observed-public',
    epistemicStatus: 'public-record',
    piiExcluded: true,
    ...(spec.wikiPk ? { wikiPath: `/objects/sekai-tatemono-bim/GlobalBuildingBim/${spec.wikiPk}` } : {}),
    sourceRef: spec.overtureBuildingId,
  });

  for (const el of bimElements) {
    const elRid = rid(`global-el-${el.elementId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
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
      sourceRef: el.epistemicStatus === 'hypothesis' ? 'murakumo-qwen4-global-bim-hypothesis' : spec.overtureBuildingId,
    });
    addEdge(buildingRid, elRid, 'building-has-bim-element', 'has-part', 'BIM Element', el.epistemicStatus === 'hypothesis' ? 'hypothesis' : 'observed');
  }

  const eqRids: string[] = [];
  for (const eq of equipmentAssets) {
    const eqRid = rid(`global-mep-${eq.assetId}`);
    eqRids.push(eqRid);
    nodes.push({
      rid: eqRid,
      domain: 'mep-equipment',
      kotobaType: ':setsubi/EquipmentAsset',
      labelJa: eq.labelLocal,
      labelEn: eq.labelEn,
      summary: `${eq.brickClass} / UNSPSC ${eq.unspscCode} / LEI ${eq.manufacturer.lei}`,
      visibilityTier: 'hypothesis-public',
      epistemicStatus: 'hypothesis',
      observedPromotionForbidden: true,
      piiExcluded: true,
      unspscCode: eq.unspscCode,
      sourceRef: `gleif:${eq.manufacturer.lei}`,
    });
    addEdge(buildingRid, eqRid, 'building-hosts-equipment', 'hosts-mep', 'MEP Asset', 'hypothesis');
  }

  for (const aec of aecSupplyChain) {
    const aRid = rid(`global-aec-${aec.entryId}`);
    nodes.push({
      rid: aRid,
      domain: 'aec-supply-chain',
      kotobaType: ':kenchiku/SupplyChainParty',
      labelJa: `${aec.organization.legalName} (${aec.role})`,
      labelEn: `${aec.organization.legalName} (${aec.role})`,
      summary: `${aec.scopeSummary} / LEI ${aec.organization.lei}`,
      visibilityTier: 'observed-public',
      epistemicStatus: aec.epistemicStatus,
      piiExcluded: true,
      sourceRef: `gleif:${aec.organization.lei}`,
    });
    addEdge(buildingRid, aRid, 'building-delivered-by', aec.role, 'AEC Supply Chain');
  }

  const valRid = rid(`global-val-${spec.buildingId}`);
  nodes.push({
    rid: valRid,
    domain: 'land-valuation-rights',
    kotobaType: ':tochi/OwnershipValuation',
    labelJa: `${ownershipValuation.ownerDisplayLabel} (${region.currency})`,
    labelEn: `${spec.nameEn} Ownership & Valuation`,
    summary: `LEI ${ownerEntity.lei} / ${region.currency} ${spec.assessedLandValuePerSqm}/sqm / PML ${spec.pmlPercent}%`,
    visibilityTier: 'hypothesis-public',
    epistemicStatus: 'hypothesis',
    observedPromotionForbidden: true,
    piiExcluded: true,
    sourceRef: `gleif:${ownerEntity.lei}`,
  });
  addEdge(buildingRid, valRid, 'building-has-valuation', 'land-right', 'Valuation & Rights', 'hypothesis');

  for (const pm of propertyManagement) {
    const pmRid = rid(`global-pm-${pm.partyId}`);
    nodes.push({
      rid: pmRid,
      domain: 'property-management-maintenance',
      kotobaType: ':kanri/ManagementParty',
      labelJa: `${pm.role}: ${pm.organization.legalName}`,
      labelEn: `${pm.role}: ${pm.organization.legalName}`,
      summary: `${pm.scopeSummary} / LEI ${pm.organization.lei}`,
      visibilityTier: pm.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: pm.epistemicStatus,
      ...(pm.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      sourceRef: `gleif:${pm.organization.lei}`,
    });
    addEdge(buildingRid, pmRid, 'building-managed-by', pm.role.toLowerCase(), 'Management Party', pm.epistemicStatus);
  }

  const inspByStatute = new Map<string, string>();
  for (const insp of statutoryInspections) {
    const iRid = rid(`global-insp-${insp.inspectionId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
    nodes.push({
      rid: iRid,
      domain: 'property-management-maintenance',
      kotobaType: ':hozen/StatutoryInspection',
      labelJa: insp.labelEn,
      labelEn: insp.labelEn,
      summary: `${insp.statuteId} / ${insp.frequencyLabel} (${insp.statusLabel})`,
      visibilityTier: insp.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: insp.epistemicStatus,
      ...(insp.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      lawId: insp.statuteId,
      articleRef: insp.provisionRef,
      sourceRef: `statute:${insp.statuteId}`,
    });
    if (eqRids[0]) addEdge(eqRids[0], iRid, 'equipment-requires-inspection', 'statutory-check', 'Statutory Inspection', insp.epistemicStatus);
    if (!inspByStatute.has(insp.statuteId)) inspByStatute.set(insp.statuteId, iRid);
  }

  for (const t of tenantAnchors) {
    const tRid = rid(`global-tenant-${t.tenantId}`);
    nodes.push({
      rid: tRid,
      domain: 'tenant-occupancy',
      kotobaType: ':tenant/TenantAnchor',
      labelJa: t.displayName,
      labelEn: t.displayName,
      summary: `${t.industryCodeScheme} ${t.industryCode} (${t.sectorLabel}) / ${t.floorTier}`,
      visibilityTier: 'observed-public',
      epistemicStatus: t.epistemicStatus,
      piiExcluded: true,
      sourceRef: t.organization ? `gleif:${t.organization.lei}` : 'public-tenant-directory',
    });
    addEdge(buildingRid, tRid, 'building-hosts-tenant', 'occupied-by', 'Anchor Tenant');
  }

  const ctrRids: string[] = [];
  for (const ctr of contracts) {
    const cRid = rid(`global-ctr-${ctr.contractId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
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
      sourceRef: ctr.visibilityTier === 'private-e2ee' ? ctr.dekKeyRef ?? 'kagitaba://unassigned' : 'public-contract-taxonomy',
    });
    addEdge(valRid, cRid, 'valuation-bound-to-contract', ctr.form, 'Contract Boundary', isHyp ? 'hypothesis' : 'observed');
  }

  for (const pol of insurancePolicies) {
    const pRid = rid(`global-ins-${pol.policyId.replace(/[^a-z0-9-]/gi, '-').toLowerCase()}`);
    nodes.push({
      rid: pRid,
      domain: 'insurance-hazard-pml',
      kotobaType: ':hoken/InsurancePolicy',
      labelJa: pol.labelEn,
      labelEn: pol.labelEn,
      summary: `${pol.insurer.legalName} (LEI ${pol.insurer.lei}) / excludesUninspected=${pol.excludesUninspectedEquipment} / flood=${pol.coversFlood} / BI=${pol.coversBusinessInterruption}`,
      visibilityTier: pol.visibilityTier,
      epistemicStatus: 'hypothesis',
      observedPromotionForbidden: true,
      piiExcluded: true,
      sourceRef: `gleif:${pol.insurer.lei}`,
    });
    if (ctrRids[0]) addEdge(ctrRids[0], pRid, 'contract-risk-transferred-by', 'insured-by', 'Insurance Cover', 'hypothesis');
  }

  for (const e of esgCertifications) {
    const eRid = rid(`global-esg-${e.certId}`);
    nodes.push({
      rid: eRid,
      domain: 'esg-statutes',
      kotobaType: ':esg/Certification',
      labelJa: `${e.scheme}: ${e.ratingOrStage}`,
      labelEn: `${e.scheme}: ${e.ratingOrStage}`,
      summary: e.notes,
      visibilityTier: e.epistemicStatus === 'observed' ? 'observed-public' : 'hypothesis-public',
      epistemicStatus: e.epistemicStatus,
      ...(e.epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      piiExcluded: true,
      sourceRef: 'esg-public-framework',
    });
    addEdge(buildingRid, eRid, 'building-assessed-by-esg', e.scheme.toLowerCase(), 'ESG Certification', e.epistemicStatus);
  }

  for (const st of statutes) {
    const sRid = rid(`global-statute-${spec.buildingId}-${st.key}`);
    nodes.push({
      rid: sRid,
      domain: 'esg-statutes',
      kotobaType: ':legal/StatuteArticle',
      labelJa: st.title,
      labelEn: st.title,
      summary: `${st.jurisdiction} / ${st.statuteId} / ${st.relevantProvisions}`,
      visibilityTier: 'observed-public',
      epistemicStatus: 'observed',
      piiExcluded: true,
      lawId: st.statuteId,
      articleRef: st.relevantProvisions,
      wikiPath: '/objects/sekai-tatemono-bim/JurisdictionStatuteCrosswalk/global-carbon-building-safety-statutes',
      sourceRef: st.sourceUrl,
    });
    const inspRid = inspByStatute.get(st.statuteId);
    if (inspRid) addEdge(inspRid, sRid, 'inspection-grounded-in-statute', 'statutory-basis', 'Statutory Basis');
    else addEdge(buildingRid, sRid, 'building-governed-by-statute', 'statutory-basis', 'Governing Statute');
  }

  const lifecycleGraph: GlobalLifecycleGraphPayload = {
    schema: GLOBAL_LIFECYCLE_GRAPH_SCHEMA,
    regionId: spec.regionId,
    buildingId: spec.buildingId,
    nodes,
    edges,
  };

  return {
    buildingId: spec.buildingId,
    regionId: spec.regionId,
    buildingRid,
    overtureBuildingId: spec.overtureBuildingId,
    nameEn: spec.nameEn,
    nameLocal: spec.nameLocal,
    address: spec.address,
    lat: spec.lat,
    lon: spec.lon,
    footprint,
    heightMeters: spec.heightMeters,
    floorsAboveGround: spec.floorsAboveGround,
    floorsBelowGround: spec.floorsBelowGround,
    grossFloorAreaSqm: spec.grossFloorAreaSqm,
    completionYear: spec.completionYear,
    structureTypeEn: spec.structureTypeEn,
    usageClass: spec.usageClass,
    zoningCode: spec.zoningCode,
    districtEnergyConnected: spec.districtEnergyConnected,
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
    photoSources,
    bimStoreys,
    bimElements,
    photoHypothesisResilienceNotes: {
      ...MURAKUMO_PHASE7_NOTES[spec.buildingId].resilienceNotes,
      epistemicStatus: 'hypothesis',
      observedPromotionForbidden: true,
      promptSha256: PHASE7_MURAKUMO_BIM_PROMPT_SHA256,
    },
    equipmentAssets,
    aecSupplyChain,
    ownershipValuation,
    propertyManagement,
    statutoryInspections,
    tenantAnchors,
    contracts,
    insurancePolicies,
    esgCertifications,
    statutes,
    lifecycleGraph,
  };
}

export interface BuiltPhase7Block {
  readonly id: string;
  readonly regionId?: GlobalInternationalRegionId;
  readonly kind: 'global-regions-manifest' | 'global-195-countries-bridge' | 'global-region-pack';
  readonly schema:
    | typeof GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA
    | typeof GLOBAL_195_BRIDGE_SCHEMA
    | typeof GLOBAL_REGION_PACK_SCHEMA;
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
  readonly payload: GlobalRegionsManifestPayload | Global195CountriesBridgePayload | GlobalRegionPackPayload;
}

export function computeDeterministicPhase7GlobalBlocks(): {
  readonly regionsManifestBlock: BuiltPhase7Block;
  readonly countriesBridgeBlock: BuiltPhase7Block;
  readonly regionPacks: readonly BuiltPhase7Block[];
} {
  // 1. Build 5 international flagship region packs (3 buildings each = +15 buildings)
  const regionPacks: BuiltPhase7Block[] = [];
  const packByRegion = new Map<GlobalInternationalRegionId, BuiltPhase7Block>();

  for (const regionId of Object.keys(CITY_SPECS) as GlobalInternationalRegionId[]) {
    const region = getGlobalRegionDescriptor(regionId)!;
    const specs = CITY_SPECS[regionId];
    const buildings = specs.map(buildGlobalBuildingRecord);
    const buildingsIndex: GlobalBuildingIndexEntry[] = buildings.map((b) => ({
      buildingId: b.buildingId,
      regionId: b.regionId,
      buildingRid: b.buildingRid,
      overtureBuildingId: b.overtureBuildingId,
      nameEn: b.nameEn,
      nameLocal: b.nameLocal,
      address: b.address,
      lat: b.lat,
      lon: b.lon,
      footprint: b.footprint,
      heightMeters: b.heightMeters,
      floorsAboveGround: b.floorsAboveGround,
      floorsBelowGround: b.floorsBelowGround,
      grossFloorAreaSqm: b.grossFloorAreaSqm,
      completionYear: b.completionYear,
      zoningCode: b.zoningCode,
      currency: region.currency,
      assessedLandValuePerSqm: b.ownershipValuation.assessedLandValuePerSqm,
      pmlPercent: b.ownershipValuation.pmlPercent,
      ownerLei: b.ownershipValuation.ownerEntity!.lei,
    }));

    const packPayload: GlobalRegionPackPayload = {
      schema: GLOBAL_REGION_PACK_SCHEMA,
      regionId,
      region,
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
      weatherBaseline: OPEN_METEO_BASELINES[regionId],
      buildingsIndex,
      buildings,
    };

    validateGlobalRegionPack(packPayload);

    const raw = new TextEncoder().encode(JSON.stringify(packPayload));
    const gz = deterministicGzipAndCid(raw);
    if (gz.compressedBytes >= MAX_GLOBAL_REGION_PACK_GZIP_BYTES) {
      throw new Error(`region-pack-too-large (${regionId}): ${gz.compressedBytes} >= ${MAX_GLOBAL_REGION_PACK_GZIP_BYTES}`);
    }
    const nodeCount = buildings.reduce((acc, b) => acc + b.lifecycleGraph.nodes.length, 0);
    const edgeCount = buildings.reduce((acc, b) => acc + b.lifecycleGraph.edges.length, 0);

    const builtPack: BuiltPhase7Block = {
      id: `region-pack-${regionId}`,
      regionId,
      kind: 'global-region-pack',
      schema: GLOBAL_REGION_PACK_SCHEMA,
      cid: gz.cid,
      url: gz.url,
      gzipBytes: gz.gzipBytes,
      compressedBytes: gz.compressedBytes,
      compressedSha256: gz.compressedSha256,
      rawBytes: gz.rawBytes,
      rawSha256: gz.rawSha256,
      entityCount: nodeCount,
      linkCount: edgeCount,
      nodeCount,
      edgeCount,
      license: 'Public Official Metadata (GLEIF LEI CC0 / Open-Meteo CC BY 4.0 / ISO 19650 / IFC 4.3 / Brick / UNSPSC v26; commercialOk, piiExcluded=true)',
      sourceProvenance: `${region.cityNameEn} 3-building 9-domain lifecycle pack (Murakumo promptSha256=${PHASE7_MURAKUMO_BIM_PROMPT_SHA256})`,
      payload: packPayload,
    };
    regionPacks.push(builtPack);
    packByRegion.set(regionId, builtPack);
  }

  // 2. Build 195-country UN M49 / ISO 3166 universal bridge
  const countries: GlobalCountryBridgeEntry[] = UN_195_TUPLES.map(([iso2, m49, nameEn, unStatus, macroRegion, hubRegionId]) => ({
    iso2,
    m49,
    nameEn,
    unStatus,
    macroRegion,
    hubRegionId,
  }));
  const bridgePayload: Global195CountriesBridgePayload = {
    schema: GLOBAL_195_BRIDGE_SCHEMA,
    observedAt: OBSERVED_AT,
    countryCount: 195,
    unMemberCount: 193,
    unObserverCount: 2,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    commonFrame: {
      informationManagementStandard: 'ISO 19650',
      bimSchema: 'IFC 4.3',
      mepOntology: 'Brick Schema 1.3',
      commodityTaxonomy: 'UNSPSC v26',
      corporateIdentifier: 'ISO 17442 GLEIF LEI',
      spatialTilingContract: 'Overture Maps Buildings + H3',
    },
    countries,
  };
  validateGlobal195Bridge(bridgePayload);

  const bridgeRaw = new TextEncoder().encode(JSON.stringify(bridgePayload));
  const bridgeGz = deterministicGzipAndCid(bridgeRaw);
  if (bridgeGz.compressedBytes >= MAX_GLOBAL_195_BRIDGE_GZIP_BYTES) {
    throw new Error(`bridge-too-large: ${bridgeGz.compressedBytes} >= ${MAX_GLOBAL_195_BRIDGE_GZIP_BYTES}`);
  }
  const countriesBridgeBlock: BuiltPhase7Block = {
    id: 'global-195-countries-bridge',
    kind: 'global-195-countries-bridge',
    schema: GLOBAL_195_BRIDGE_SCHEMA,
    cid: bridgeGz.cid,
    url: bridgeGz.url,
    gzipBytes: bridgeGz.gzipBytes,
    compressedBytes: bridgeGz.compressedBytes,
    compressedSha256: bridgeGz.compressedSha256,
    rawBytes: bridgeGz.rawBytes,
    rawSha256: bridgeGz.rawSha256,
    entityCount: 195,
    linkCount: 195,
    nodeCount: 195,
    edgeCount: 195,
    license: 'Public Official Reference (UN M49 / ISO 3166-1 / ISO 19650 / IFC 4.3 / GLEIF LEI CC0 / Overture H3; commercialOk, piiExcluded=true)',
    sourceProvenance: '195 sovereign states (193 UN members + 2 observers) mapped to 6 flagship hubs & universal BIM/LEI common frame',
    payload: bridgePayload,
  };

  // 3. Build compact global-regions-manifest (~2-4 KiB gz, ZERO per-building BIM payloads!)
  const regionPointers: GlobalRegionsManifestPointerEntry[] = GLOBAL_FLAGSHIP_REGIONS.map((r) => {
    if (r.regionId === 'jp-tokyo-marunouchi') {
      return {
        regionId: r.regionId,
        countryIso2: r.countryIso2,
        cityNameEn: r.cityNameEn,
        currency: r.currency,
        center: r.center,
        bbox: r.bbox,
        h3Index: r.h3Index,
        buildingCount: 3,
        buildingIds: r.buildingIds,
        reusesPhase6TokyoBlocks: true,
        packCid: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.cid,
        packUrl: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.url,
        packCompressedBytes: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.compressedBytes,
        weatherProvider: r.weatherProvider,
      };
    }
    const built = packByRegion.get(r.regionId)!;
    return {
      regionId: r.regionId,
      countryIso2: r.countryIso2,
      cityNameEn: r.cityNameEn,
      currency: r.currency,
      center: r.center,
      bbox: r.bbox,
      h3Index: r.h3Index,
      buildingCount: 3,
      buildingIds: r.buildingIds,
      reusesPhase6TokyoBlocks: false,
      packCid: built.cid,
      packUrl: built.url,
      packCompressedBytes: built.compressedBytes,
      weatherProvider: r.weatherProvider,
    };
  });

  const manifestPayload: GlobalRegionsManifestPayload = {
    schema: GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA,
    observedAt: OBSERVED_AT,
    flagshipRegionCount: 6,
    totalFlagshipBuildings: 18,
    fallbackCountryCount: 195,
    embedsFullBim: false,
    inactiveRegionsByteBudget: 0,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    containsNaturalPersonPii: false,
    containsRawContractText: false,
    r2Used: false,
    b2BackedOnly: true,
    fallbackBridgeCid: countriesBridgeBlock.cid,
    fallbackBridgeUrl: countriesBridgeBlock.url,
    fallbackBridgeCompressedBytes: countriesBridgeBlock.compressedBytes,
    regions: regionPointers,
  };

  const manifestRaw = new TextEncoder().encode(JSON.stringify(manifestPayload));
  const manifestGz = deterministicGzipAndCid(manifestRaw);
  if (manifestGz.compressedBytes >= MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES) {
    throw new Error(`global-regions-manifest-too-large: ${manifestGz.compressedBytes} >= ${MAX_GLOBAL_REGIONS_MANIFEST_GZIP_BYTES}`);
  }
  const regionsManifestBlock: BuiltPhase7Block = {
    id: 'global-regions-manifest',
    kind: 'global-regions-manifest',
    schema: GLOBAL_REGIONS_MANIFEST_BLOCK_SCHEMA,
    cid: manifestGz.cid,
    url: manifestGz.url,
    gzipBytes: manifestGz.gzipBytes,
    compressedBytes: manifestGz.compressedBytes,
    compressedSha256: manifestGz.compressedSha256,
    rawBytes: manifestGz.rawBytes,
    rawSha256: manifestGz.rawSha256,
    entityCount: 6,
    linkCount: 7,
    nodeCount: 6,
    edgeCount: 7,
    license: 'Public Official Metadata (6 Flagship Cities + 195-Country Fallback Index; commercialOk, piiExcluded=true)',
    sourceProvenance: 'Compact global spatial router manifest (<4 KiB gz) indexing 6 flagship cities (reusing Tokyo Phase 6A) and 195-country fallback',
    payload: manifestPayload,
  };

  return { regionsManifestBlock, countriesBridgeBlock, regionPacks };
}

async function probeGleifLive() {
  const uniqueLeis = [...new Set(Object.values(GLOBAL_CORPS).map((c) => c.lei))];
  const results: Array<{ lei: string; status: number; legalName: string | null; ok: boolean }> = [];
  for (let i = 0; i < uniqueLeis.length; i += 6) {
    const batch = await Promise.all(
      uniqueLeis.slice(i, i + 6).map(async (lei) => {
        const res = await fetch(`https://api.gleif.org/api/v1/lei-records/${lei}`, {
          headers: { accept: 'application/vnd.api+json', 'user-agent': 'yataverse-phase7-verifier/1.0' },
          signal: AbortSignal.timeout(15_000),
        });
        if (res.status !== 200) return { lei, status: res.status, legalName: null, ok: false };
        const json = await res.json() as { data?: { attributes?: { entity?: { legalName?: { name?: string } } } } };
        return { lei, status: 200, legalName: json.data?.attributes?.entity?.legalName?.name ?? null, ok: true };
      }),
    );
    results.push(...batch);
  }
  return { ok: results.every((r) => r.ok), totalChecked: results.length, failed: results.filter((r) => !r.ok), results };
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
  if (res.status !== 200) throw new Error(`verify-live-http-failed: ${entry.id} status=${res.status}`);
  const cacheControl = res.headers.get('cache-control') ?? '';
  if (!cacheControl.includes('immutable')) throw new Error(`verify-live-immutable-missing: ${entry.id} ${cacheControl}`);
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength !== entry.compressedBytes) {
    throw new Error(`verify-live-length-mismatch: ${entry.id} expected=${entry.compressedBytes} got=${body.byteLength}`);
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

function summarizeBlock(block: BuiltPhase7Block) {
  return {
    id: block.id,
    ...(block.regionId ? { regionId: block.regionId } : {}),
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
  const probeGleif = args.includes('--probe-gleif');

  if (verifyLiveOnly) {
    const { GLOBAL_BUILDING_TWIN_MANIFEST } = await import('../ontology/sub-earth/global-building-twin-manifest.mts');
    const allPins = [
      GLOBAL_BUILDING_TWIN_MANIFEST.regionsManifestBlock,
      GLOBAL_BUILDING_TWIN_MANIFEST.countriesBridgeBlock,
      ...GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks,
    ];
    const results = [];
    for (const pin of allPins) {
      results.push(await verifyLiveBlock(pin, DEFAULT_BASE_URL));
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

  const { regionsManifestBlock, countriesBridgeBlock, regionPacks } = computeDeterministicPhase7GlobalBlocks();
  const gleifAudit = probeGleif ? await probeGleifLive() : null;
  const allBlocks = [regionsManifestBlock, countriesBridgeBlock, ...regionPacks];

  if (!execute) {
    process.stdout.write(JSON.stringify({
      ok: gleifAudit ? gleifAudit.ok : true,
      mode: 'VALIDATE_ONLY',
      pinned: false,
      blockCount: allBlocks.length,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      ...(gleifAudit ? { gleifAudit: { ok: gleifAudit.ok, totalChecked: gleifAudit.totalChecked, failedCount: gleifAudit.failed.length } } : {}),
      regionsManifestBlock: summarizeBlock(regionsManifestBlock),
      countriesBridgeBlock: summarizeBlock(countriesBridgeBlock),
      regionPacks: regionPacks.map(summarizeBlock),
    }, null, 2) + '\n');
    return;
  }

  if (probeGleif && gleifAudit && !gleifAudit.ok) {
    throw new Error('gleif-audit-failed: aborting execute');
  }

  const cfg = loadConfig(process.env);
  const cacaoKey = loadKey(process.env);
  if (!cacaoKey) {
    throw new Error('admin-key-missing: ~/.config/yataverse/admin.key is required for CACAO pinning (ADR-0093)');
  }
  const authorize = makeAuthorizer(cfg, { cacaoKey });
  const client = makeClient(cfg, { authorize });

  const pinnedBlocks = [];
  for (const block of allBlocks) {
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
    blockCount: pinnedBlocks.length,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    ...(gleifAudit ? { gleifAudit: { ok: gleifAudit.ok, totalChecked: gleifAudit.totalChecked, failedCount: gleifAudit.failed.length } } : {}),
    regionsManifestBlock: pinnedBlocks[0],
    countriesBridgeBlock: pinnedBlocks[1],
    regionPacks: pinnedBlocks.slice(2),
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
