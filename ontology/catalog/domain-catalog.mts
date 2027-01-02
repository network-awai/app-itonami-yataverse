// Unified public domain ontology catalog (codex:AWAI-4650).
//
// Every count below comes from a manifest/receipt actually inspected in
// network-awai/app-itonami-yataverse or in the local cloud-itonami/itonami
// checkout at observedAt. Domains whose full B2 pack manifest was not
// inspected here carry entityCount/shardCount/bytesStored = null (never
// fabricated) and queryability 'metadata-only' with an honest reason.
// Private/encrypted packs are excluded fail-closed: no private CID, bucket
// credential or encrypted payload is ever exposed by this catalog.
import {
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_POLICY,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
} from '../position-map/position-map.mts';
import type { PositionMapDesignDecision } from '../position-map/position-map.mts';
import {
  SEEDED_APP_STORE_SYNC_BASIS_CID,
  SEEDED_APP_STORE_SYNC_ENTITY_COUNT,
  SEEDED_APP_STORE_SYNC_OBSERVED_AT,
} from '../app-store-sync/latest-snapshot.generated.mts';
import { TOKKYO_SOURCE } from '../tokkyo/latest-manifest.generated.mts';
import { REALTIME_SNAPSHOT_MANIFEST } from '../realtime/realtime-telemetry-ontology.mts';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../sub-earth/tokyo-station-manifest.mts';
import { SEAMLESS_MOBILITY_MANIFEST } from '../sub-earth/seamless-mobility-manifest.mts';
import { BUILDING_BIM_LIFECYCLE_MANIFEST } from '../sub-earth/building-bim-lifecycle-manifest.mts';
import { GLOBAL_BUILDING_TWIN_MANIFEST } from '../sub-earth/global-building-twin-manifest.mts';

export const DOMAIN_CATALOG_SCHEMA = 'yataverse.ontology.domain-catalog/v1' as const;
export const DOMAIN_CATALOG_OBSERVED_AT = '2026-12-21T12:00:00.000Z' as const;
export const DOMAIN_CATALOG_SCOPE = 'codex:AWAI-4650' as const;

export const QUERYABILITIES = Object.freeze(['live-full', 'live-indexed', 'live-snapshot', 'metadata-only'] as const);
export type DomainQueryability = (typeof QUERYABILITIES)[number];
export const STORAGE_PLANES = Object.freeze(['b2-public-sharded', 'seeded-snapshot', 'partitioned-index', 'metadata-receipt'] as const);
export type DomainStoragePlane = (typeof STORAGE_PLANES)[number];

export type DomainObjectType = {
  apiName: string;
  rid: string;
  primaryKey: string;
  displayProperty: string;
  description: string;
  kotobaType?: string;
};

export type DomainLinkType = {
  apiName: string;
  rid: string;
  fromDomain: string;
  fromType: string;
  toDomain: string;
  toType: string;
  relationKind: string;
  crossDomain: boolean;
  evidenceStatus: 'observed' | 'hypothesis' | 'schema-bridge';
  kotobaLinkType?: string;
};

export type DomainCatalogEntry = {
  domainId: string;
  rid: string;
  displayName: string;
  displayNameJa: string;
  description: string;
  sourceRepo: string;
  sourceRef: string;
  observedAt: string;
  entityCount: number | null;
  shardCount: number | null;
  bytesStored: number | null;
  license: string;
  commercialOk: boolean;
  objectTypes: DomainObjectType[];
  linkTypes: DomainLinkType[];
  storagePlane: DomainStoragePlane;
  queryability: DomainQueryability;
  queryabilityReason: string;
  basisCid: string | null;
  defaultSqlPreset: string;
};

export type CrossDomainBridge = {
  apiName: string;
  fromDomain: string;
  fromType: string;
  toDomain: string;
  toType: string;
  relationKind: string;
  evidenceStatus: 'observed' | 'hypothesis' | 'schema-bridge';
  sourceRef: string;
};

function ot(domain: string, apiName: string, primaryKey: string, displayProperty: string, description: string): DomainObjectType {
  return { apiName, rid: 'ri.ontology.yataverse.domain-' + domain + '.' + apiName.toLowerCase(), primaryKey, displayProperty, description };
}
function lt(apiName: string, fromDomain: string, fromType: string, toDomain: string, toType: string, relationKind: string, evidenceStatus: DomainLinkType['evidenceStatus']): DomainLinkType {
  return {
    apiName,
    rid: 'ri.ontology.yataverse.domain-link.' + apiName.toLowerCase(),
    fromDomain, fromType, toDomain, toType, relationKind,
    crossDomain: fromDomain !== toDomain,
    evidenceStatus,
  };
}

const PARTITIONED_INDEX_ROOT = 'bafkreidk7mkwhtkmhrj7w7o3iug6usglwcpor2a4lwi7y4krhejj3yvmbm';

export const DOMAIN_CATALOG: readonly DomainCatalogEntry[] = Object.freeze([
  {
    domainId: 'partitioned-index',
    rid: 'ri.ontology.yataverse.domain.partitioned-index',
    displayName: 'Partitioned Inverted Index',
    displayNameJa: '分割転置索引',
    description: '955-shard partitioned inverted index over the public ontology corpus, queried live by the Worker via /ontology/v2/index-lookup (AWAI-4502/AWAI-4614).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'docs/evidence/inverted-index-partitioned-bench-20261221/README.md',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: 37246599,
    shardCount: 955,
    bytesStored: null,
    license: 'public-index-metadata',
    commercialOk: true,
    objectTypes: [
      ot('partitioned-index', 'IndexPartition', 'partitionIndex', 'rootCid', 'One partition of the public partitioned inverted index.'),
      ot('partitioned-index', 'IndexKey', 'key', 'key', 'A public index key lookup result (lei/jcn/sanction/tok/asn/cikp families measured live).'),
    ],
    linkTypes: [
      lt('partition-contains-key', 'partitioned-index', 'IndexPartition', 'partitioned-index', 'IndexKey', 'contains', 'observed'),
      lt('index-key-matches-corporate', 'partitioned-index', 'IndexKey', 'corporate', 'CorporateEntity', 'matches-entity', 'schema-bridge'),
    ],
    storagePlane: 'partitioned-index',
    queryability: 'live-indexed',
    queryabilityReason: 'Live POST /ontology/v2/index-lookup benchmarked 2026-12-21 (130 requests, partitionCount 16 in live responses). The 955-shard / 37,246,599 scanned-row figures are the AWAI-4502 corpus counts from the brief, not re-measured in that run.',
    basisCid: PARTITIONED_INDEX_ROOT,
    defaultSqlPreset: "SELECT key, partitionIndex FROM IndexKey ORDER BY key LIMIT 20",
  },
  {
    domainId: 'corporate',
    rid: 'ri.ontology.yataverse.domain.corporate',
    displayName: 'Corporate & Public Entities (hojin-chishiki)',
    displayNameJa: '法人・公共知識',
    description: 'Japanese corporate registry, GLEIF/EDGAR-style entity identifiers, filings and invoice registration (Wave 9 hojin full closure, AWAI-4462).',
    sourceRepo: 'cloud-itonami/itonami',
    sourceRef: 'docs/evidence/wave9-hojin-full-20261216/wave9-hojin-b2-receipt.json',
    observedAt: '2026-12-16T02:04:10.157Z',
    entityCount: 250792,
    shardCount: null,
    bytesStored: null,
    license: 'public-registry-sources',
    commercialOk: true,
    objectTypes: [
      ot('corporate', 'CorporateEntity', 'entityId', 'legalName', 'A public corporate or public entity (JCN/LEI keyed).'),
      ot('corporate', 'CorporateFiling', 'filingId', 'entityId', 'A public filing or registration record for an entity.'),
    ],
    linkTypes: [
      lt('entity-has-filing', 'corporate', 'CorporateEntity', 'corporate', 'CorporateFiling', 'has-filing', 'observed'),
      lt('entity-headquartered-in', 'corporate', 'CorporateEntity', 'geospatial', 'GeoFeature', 'headquartered-in', 'schema-bridge'),
      lt('entity-bids-tender', 'corporate', 'CorporateEntity', 'government', 'Tender', 'bids-for', 'schema-bridge'),
      lt('entity-governed-by-statute', 'corporate', 'CorporateEntity', 'legal', 'Statute', 'governed-by', 'schema-bridge'),
      lt('entity-sanction-match', 'corporate', 'CorporateEntity', 'crypto-sanctions', 'SanctionEntry', 'sanction-match', 'hypothesis'),
      lt('entity-manufactures-substance', 'corporate', 'CorporateEntity', 'medical', 'Substance', 'manufactures', 'schema-bridge'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'metadata-only',
    queryabilityReason: 'Wave 9 receipt persisted 250792 entities to Backblaze B2 (b2BackedOnly, r2Used=false, fullTextBytesHeld=0) with a v1 viewer root; full multi-shard row reads are not yet exposed through a public Range/index route in this Worker, so schema and bridge navigation is live while bulk row export is pending.',
    basisCid: 'bafyreigcmb2f77imvay2xfn7v2pr4hcobdqwdxchtu6td3z26vqkumbnxm',
    defaultSqlPreset: "SELECT entityId, legalName, jcn FROM CorporateEntity ORDER BY entityId LIMIT 20",
  },
  {
    domainId: 'medical',
    rid: 'ri.ontology.yataverse.domain.medical',
    displayName: 'Medical Knowledge (iryo-chishiki)',
    displayNameJa: '医療知識',
    description: 'ICD/ATC/drug/device concepts and crosswalks with multi-hop links (schema page; see queryability note).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'linear:AWAI-4650 (iryo-chishiki Wave 11-13 baselines referenced; no B2 manifest inspected in this checkout)',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'public-sources-per-source-verification-required',
    commercialOk: true,
    objectTypes: [
      ot('medical', 'MedicalConcept', 'icd11Code', 'displayName', 'ICD-11 chapter/block concept.'),
      ot('medical', 'Substance', 'atcCode', 'displayName', 'ATC-classified substance.'),
      ot('medical', 'DrugProduct', 'productId', 'displayName', 'Public drug product record.'),
      ot('medical', 'MedicalDevice', 'deviceId', 'displayName', 'Public medical device record.'),
    ],
    linkTypes: [
      lt('concept-has-substance', 'medical', 'MedicalConcept', 'medical', 'Substance', 'classified-as', 'schema-bridge'),
      lt('substance-made-by', 'medical', 'Substance', 'corporate', 'CorporateEntity', 'manufactured-by', 'schema-bridge'),
      lt('product-contains-substance', 'medical', 'DrugProduct', 'medical', 'Substance', 'contains', 'schema-bridge'),
    ],
    storagePlane: 'metadata-receipt',
    queryability: 'metadata-only',
    queryabilityReason: 'No public B2 manifest for iryo-chishiki was inspected in network-awai/app-itonami-yataverse or the local cloud-itonami/itonami checkout at observedAt. Full B2 shard export pending public Range access; schema, crosswalks and bridges navigate honestly instead of returning fabricated rows or a dead 404.',
    basisCid: null,
    defaultSqlPreset: "SELECT icd11Code, displayName FROM MedicalConcept ORDER BY icd11Code LIMIT 20",
  },
  {
    domainId: 'geospatial',
    rid: 'ri.ontology.yataverse.domain.geospatial',
    displayName: 'Geospatial & Infrastructure (chikyu-kukan)',
    displayNameJa: '地球空間・インフラ',
    description: 'GeoNames places, airports, ports, buildings, maritime/aviation/weather features (schema page; see queryability note).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'linear:AWAI-4650 (chikyu-kukan Wave 11-13 baselines referenced; no B2 manifest inspected in this checkout)',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'public-sources-per-source-verification-required',
    commercialOk: true,
    objectTypes: [
      ot('geospatial', 'GeoFeature', 'geonamesId', 'displayName', 'A named geographic feature.'),
      ot('geospatial', 'Airport', 'iataCode', 'displayName', 'A public airport record.'),
      ot('geospatial', 'Port', 'portId', 'displayName', 'A public port record.'),
    ],
    linkTypes: [
      lt('feature-near-airport', 'geospatial', 'GeoFeature', 'geospatial', 'Airport', 'near', 'schema-bridge'),
      lt('airport-serves-feature', 'geospatial', 'Airport', 'geospatial', 'GeoFeature', 'serves', 'schema-bridge'),
    ],
    storagePlane: 'metadata-receipt',
    queryability: 'metadata-only',
    queryabilityReason: 'No public B2 manifest for chikyu-kukan was inspected in this checkout at observedAt. Full B2 shard export pending public Range access; schema navigation is live.',
    basisCid: null,
    defaultSqlPreset: "SELECT geonamesId, displayName FROM GeoFeature ORDER BY displayName LIMIT 20",
  },
  {
    domainId: 'legal',
    rid: 'ri.ontology.yataverse.domain.legal',
    displayName: 'Legal & Judicial (horei-shihou)',
    displayNameJa: '法令・司法',
    description: 'Laws, statutes, court rulings and treaties (horei/shihou; schema page, see queryability note).',
    sourceRepo: 'cloud-itonami/itonami',
    sourceRef: 'ontology/shiho-gyosei-ontology.kotoba',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'official-public-texts',
    commercialOk: true,
    objectTypes: [
      ot('legal', 'Statute', 'statuteId', 'displayName', 'A public statute or law.'),
      ot('legal', 'CourtCase', 'caseId', 'displayName', 'A public court ruling.'),
      ot('legal', 'Treaty', 'treatyId', 'displayName', 'A public treaty record.'),
    ],
    linkTypes: [
      lt('case-interprets-statute', 'legal', 'CourtCase', 'legal', 'Statute', 'interprets', 'schema-bridge'),
      lt('statute-governs-entity', 'legal', 'Statute', 'corporate', 'CorporateEntity', 'governs', 'schema-bridge'),
    ],
    storagePlane: 'metadata-receipt',
    queryability: 'metadata-only',
    queryabilityReason: 'The shiho-gyosei ontology source exists in cloud-itonami/itonami, but no public B2 row manifest was inspected here. Full B2 shard export pending public Range access.',
    basisCid: null,
    defaultSqlPreset: "SELECT statuteId, displayName FROM Statute ORDER BY displayName LIMIT 20",
  },
  {
    domainId: 'government',
    rid: 'ri.ontology.yataverse.domain.government',
    displayName: 'Government & Procurement (gyosei)',
    displayNameJa: '行政・調達',
    description: 'Tenders, gazettes and agencies (schema page, see queryability note).',
    sourceRepo: 'cloud-itonami/itonami',
    sourceRef: 'ontology/gyosei-7jurisdictions-ontology.kotoba',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'official-public-texts',
    commercialOk: true,
    objectTypes: [
      ot('government', 'Tender', 'tenderId', 'displayName', 'A public procurement tender.'),
      ot('government', 'GovernmentAgency', 'agencyId', 'displayName', 'A public government agency.'),
      ot('government', 'GazetteNotice', 'noticeId', 'displayName', 'A public gazette notice.'),
    ],
    linkTypes: [
      lt('tender-issued-by', 'government', 'Tender', 'government', 'GovernmentAgency', 'issued-by', 'schema-bridge'),
      lt('tender-won-by', 'government', 'Tender', 'corporate', 'CorporateEntity', 'won-by', 'schema-bridge'),
    ],
    storagePlane: 'metadata-receipt',
    queryability: 'metadata-only',
    queryabilityReason: 'The gyosei 7-jurisdiction ontology source exists in cloud-itonami/itonami, but no public B2 row manifest was inspected here. Full B2 shard export pending public Range access.',
    basisCid: null,
    defaultSqlPreset: "SELECT tenderId, displayName FROM Tender ORDER BY tenderId LIMIT 20",
  },
  {
    domainId: 'crypto-sanctions',
    rid: 'ri.ontology.yataverse.domain.crypto-sanctions',
    displayName: 'Crypto & Sanctions (angoshisan)',
    displayNameJa: '暗号資産・制裁',
    description: 'Public chain identifiers and OFAC-style sanction entries; public metadata only, never private keys or payloads.',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'docs/evidence/inverted-index-partitioned-bench-20261221/README.md',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'public-sanctions-metadata',
    commercialOk: true,
    objectTypes: [
      ot('crypto-sanctions', 'SanctionEntry', 'entryId', 'displayName', 'A public sanctions list entry (identifier metadata only).'),
      ot('crypto-sanctions', 'CryptoAsset', 'assetId', 'displayName', 'A public crypto asset identifier record.'),
    ],
    linkTypes: [
      lt('entry-matches-entity', 'crypto-sanctions', 'SanctionEntry', 'corporate', 'CorporateEntity', 'matches', 'hypothesis'),
    ],
    storagePlane: 'partitioned-index',
    queryability: 'live-indexed',
    queryabilityReason: 'Sanction keys (sanction:SDN-*, ofac-sdn:*) were measured live through the partitioned index on 2026-12-21; full entity rows are not exposed, only identifier lookups and schema pages.',
    basisCid: PARTITIONED_INDEX_ROOT,
    defaultSqlPreset: "SELECT entryId, displayName FROM SanctionEntry ORDER BY entryId LIMIT 20",
  },
  {
    domainId: 'mathematics',
    rid: 'ri.ontology.yataverse.domain.mathematics',
    displayName: 'Mathematics Coverage',
    displayNameJa: '数学カバレッジ',
    description: 'MSC2020 mathematics classification seeded snapshot (itonami-mathematics-coverage-1365 per AWAI-4650 brief) with composite Msc2020Shard handling in the Worker.',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'worker/src/ontology.mts (COMPOSITE_SHARD_TABLE=Msc2020Shard)',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'public-classification',
    commercialOk: true,
    objectTypes: [
      ot('mathematics', 'Msc2020Code', 'mscCode', 'displayName', 'An MSC2020 classification code.'),
      ot('mathematics', 'MathematicsTopic', 'topicId', 'displayName', 'A mathematics topic crosswalked from MSC2020.'),
    ],
    linkTypes: [
      lt('msc-crosswalks-topic', 'mathematics', 'Msc2020Code', 'mathematics', 'MathematicsTopic', 'crosswalks-to', 'schema-bridge'),
      lt('msc-classifies-subject', 'mathematics', 'Msc2020Code', 'position-map', 'PositioningSubject', 'classifies', 'schema-bridge'),
    ],
    storagePlane: 'seeded-snapshot',
    queryability: 'live-snapshot',
    queryabilityReason: 'Seeded MSC2020 snapshot objects resolve through the Worker composite-shard path; the full itonami-mathematics-coverage-1365 pack manifest was not re-inspected in this checkout, so no total count is claimed.',
    basisCid: null,
    defaultSqlPreset: "SELECT mscCode, displayName FROM Msc2020Code ORDER BY mscCode LIMIT 20",
  },
  {
    domainId: 'value-chain',
    rid: 'ri.ontology.yataverse.domain.value-chain',
    displayName: 'Value Chain Benchmarks',
    displayNameJa: 'バリューチェーン',
    description: 'Supply-chain value benchmarks built from VALUE_CHAIN_DATA in this repository (AWAI-4546); data is not authority.',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/value-chain/value-chain-sql.mts',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: 6,
    shardCount: null,
    bytesStored: null,
    license: 'public-filings-derived',
    commercialOk: true,
    objectTypes: [
      ot('value-chain', 'SupplyChainBenchmark', 'chainId', 'chainLabel', 'A value-chain benchmark row.'),
      ot('value-chain', 'ValueChainNode', 'nodeId', 'nodeLabel', 'A node in a value chain.'),
    ],
    linkTypes: [
      lt('benchmark-has-node', 'value-chain', 'SupplyChainBenchmark', 'value-chain', 'ValueChainNode', 'has-node', 'observed'),
    ],
    storagePlane: 'seeded-snapshot',
    queryability: 'live-snapshot',
    queryabilityReason: 'Six benchmark rows are built deterministically from VALUE_CHAIN_DATA in-repo and resolve as seeded Wiki objects.',
    basisCid: null,
    defaultSqlPreset: "SELECT chainId, chainLabel, participantCapturePct FROM SupplyChainBenchmark ORDER BY chainId LIMIT 20",
  },
  {
    domainId: 'position-map',
    rid: 'ri.ontology.yataverse.domain.position-map',
    displayName: 'Ontology Positioning Map (oac-six-ways)',
    displayNameJa: 'オントロジー位置づけマップ',
    description: 'Canonical oac-six-ways positioning map subjects (AWAI-4234) exposed as Wiki objects.',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/position-map/position-map.mts',
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    entityCount: 6,
    shardCount: null,
    bytesStored: null,
    license: 'Apache-2.0',
    commercialOk: true,
    objectTypes: [
      ot('position-map', 'PositioningSubject', 'subjectId', 'label', 'A positioned ontology-as-code subject.'),
    ],
    linkTypes: [
      lt('subject-compared-in-map', 'position-map', 'PositioningSubject', 'position-map', 'PositioningSubject', 'compared-with', 'observed'),
    ],
    storagePlane: 'seeded-snapshot',
    queryability: 'live-snapshot',
    queryabilityReason: 'Six subjects from canonicalPositionMap in-repo resolve as seeded Wiki objects with symmetric compared-with links.',
    basisCid: null,
    defaultSqlPreset: "SELECT subjectId, label FROM PositioningSubject ORDER BY subjectId LIMIT 20",
  },
  {
    domainId: 'sekai',
    rid: 'ri.ontology.yataverse.domain.sekai',
    displayName: 'World States & Reserves (sekai)',
    displayNameJa: '世界・国家・準備高',
    description: 'Country/currency/reserve snapshots with a live readback receipt (manifestCid pinned in ontology/sekai/readback-receipt.json).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/sekai/readback-receipt.json',
    observedAt: '2026-12-17T13:38:33.336Z',
    entityCount: null,
    shardCount: null,
    bytesStored: null,
    license: 'public-official-statistics',
    commercialOk: true,
    objectTypes: [
      ot('sekai', 'Country', 'kokkaId', 'displayName', 'A country snapshot row.'),
      ot('sekai', 'ReserveObservation', 'observationId', 'kokkaId', 'A reserves observation row.'),
    ],
    linkTypes: [
      lt('observation-of-country', 'sekai', 'ReserveObservation', 'sekai', 'Country', 'observed-for', 'observed'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'metadata-only',
    queryabilityReason: 'Readback receipt is live-verified (allMatch=true) against pinned snapshot CIDs; bulk row export through this Wiki is schema/navigation only in v1.',
    basisCid: 'bafyreidlv3eiefpy4vy3hvwbs3evdjy76vaixhvqanpadbm6awdx4k3xgq',
    defaultSqlPreset: "SELECT kokkaId, displayName FROM Country ORDER BY kokkaId LIMIT 20",
  },
  {
    domainId: 'aviation',
    rid: 'ri.ontology.yataverse.domain.aviation',
    displayName: 'Aviation (koku-sekai travel)',
    displayNameJa: '航空',
    description: 'Airlines/airports/routes travel snapshots counted in the sekai readback receipt (Kokugaisha 6161, Kuko 86551, Koro 67663).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/sekai/readback-receipt.json',
    observedAt: '2026-12-17T13:38:33.336Z',
    entityCount: 160275,
    shardCount: null,
    bytesStored: null,
    license: 'public-sources-per-source-verification-required',
    commercialOk: true,
    objectTypes: [
      ot('aviation', 'Airline', 'airlineId', 'displayName', 'A public airline record.'),
      ot('aviation', 'Airport', 'iataCode', 'displayName', 'A public airport record.'),
      ot('aviation', 'Route', 'routeId', 'displayName', 'A public route record.'),
    ],
    linkTypes: [
      lt('airline-serves-airport', 'aviation', 'Airline', 'aviation', 'Airport', 'serves', 'schema-bridge'),
      lt('route-connects-airports', 'aviation', 'Route', 'aviation', 'Airport', 'connects', 'schema-bridge'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'metadata-only',
    queryabilityReason: 'Counts are the sekai receipt coverage-kensu values (6161+86551+67663=160275) verified 2026-12-17; Wiki v1 exposes schema/navigation for these rows, not bulk export.',
    basisCid: 'bafyreidlv3eiefpy4vy3hvwbs3evdjy76vaixhvqanpadbm6awdx4k3xgq',
    defaultSqlPreset: "SELECT iataCode, displayName FROM Airport ORDER BY iataCode LIMIT 20",
  },
  {
    domainId: 'wikipedia-hyakka',
    rid: 'ri.ontology.yataverse.domain.wikipedia-hyakka',
    displayName: 'Wikipedia / Wikidata Hyakka (hyakka-chishiki)',
    displayNameJa: 'Wikipedia / Wikidata 百科',
    description: 'Wikipedia articles (CC BY-SA 4.0, structured facts/QIDs/langlinks metadata-only by default) linked to Wikidata entities (CC0-1.0) with P31/P17 and identifier claims (P1278 LEI, P494 ICD-10, P267 ATC, P1566 GeoNames, P239 ICAO, P498 ISO-4217, MIC/CIK/IMO). Registered from the AWAI-4659 live coverage audit (AWAI-4671); body text mirroring requires the commercial-ok-body B2 gate. Track 3 (AWAI-4661) 4-5 hop crosswalks join Wikidata items to the corporate, medical and geospatial domains; finance identifier claims (CIK/MIC) join through the corporate domain in this catalog.',
    sourceRepo: 'cloud-itonami/itonami',
    sourceRef: 'docs/evidence/hyakka-chishiki-coverage-20261221/baseline-coverage.json',
    observedAt: '2026-12-21T14:14:05.597Z',
    entityCount: 3448,
    shardCount: 525,
    bytesStored: 1197462769,
    license: 'Wikidata CC0-1.0; Wikipedia CC BY-SA 4.0 (metadata-only default, fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('wikipedia-hyakka', 'WikipediaArticle', 'qid', 'title', 'A Wikipedia article stub bound to its Wikidata item (site, pageid, QID, title, langlink/category/link counts; no body text held).'),
      ot('wikipedia-hyakka', 'WikidataEntity', 'qid', 'label', 'A Wikidata item (CC0) with P31/P17 and identifier claims used for cross-domain joins.'),
      ot('wikipedia-hyakka', 'HyakkaClaim', 'claimId', 'qid', 'A structured Wikipedia/Wikidata fact claim (identifier or statement) in the verified hyakka-chishiki slice; fullTextBytesHeld=0.'),
    ],
    linkTypes: [
      lt('article-same-as-wikidata', 'wikipedia-hyakka', 'WikipediaArticle', 'wikipedia-hyakka', 'WikidataEntity', 'same-as', 'observed'),
      lt('wikidata-entity-matches-corporate', 'wikipedia-hyakka', 'WikidataEntity', 'corporate', 'CorporateEntity', 'matches-entity', 'schema-bridge'),
      lt('wikidata-entity-matches-medical', 'wikipedia-hyakka', 'WikidataEntity', 'medical', 'MedicalConcept', 'matches-entity', 'schema-bridge'),
      lt('wikidata-entity-matches-geospatial', 'wikipedia-hyakka', 'WikidataEntity', 'geospatial', 'GeoFeature', 'matches-entity', 'schema-bridge'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'AWAI-4676 live routes serve the verified B2 pack (basisCid below, 54 entities, 82 edges, verified manifestCid) via /ontology/v1/domains/wikipedia-hyakka/objects, /objects/:type/:pk and bounded read-only /sql with fullTextBytesHeld=0. AWAI-5024 connects the live 525-shard jawiki-20261201 dataset (1,197,462,769 B compressed; 1,530,570 mainspace articles, 1,914,115 QID-bound pages, 160,582,846 resolved pagelinks, 18,314,150 langlinks, 957,987 mainspace redirects; manifestSha256 2ca793cd4c521f092d2696bbab9e8606c7a9f3975cb420c4b58e84a5b4782e9b) via read-only allowlisted /ontology/v1/domains/wikipedia-hyakka/shards and Range-streamed /shards/:file on Backblaze B2 (r2Used=false).',
    basisCid: 'bafkreihpuqsvi5gnj76tlgdo5hlo5dntujdufg3mdtqhdcnikbphtyk6yi',
    defaultSqlPreset: "SELECT COUNT(*) AS n FROM entities",
  },
  {
    domainId: 'app-store-sync',
    rid: 'ri.ontology.yataverse.domain.app-store-sync',
    displayName: 'App Store & Cloud Sites Sync (itonami.cloud × store.itonami.app)',
    displayNameJa: 'アプリストア・公開サイト同期',
    description: 'Single source of truth reconciling itonami.cloud (/sites/, marketplace.json, open-business.json read-only, public-bot-app-profiles) with store.itonami.app (site-manifest.json, pointer expiry) and network-awai/awai-os (pointer-envelope.json, pinned catalog-envelope.json, Catalog.java allowlist) via Ontology SQL tables cloud_site_apps, store_catalog_apps, app_correspondence, and view v_app_sync_drift (AWAI-3758 / AWAI-4412).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/app-store-sync/latest-snapshot.json',
    observedAt: SEEDED_APP_STORE_SYNC_OBSERVED_AT,
    entityCount: SEEDED_APP_STORE_SYNC_ENTITY_COUNT,
    shardCount: null,
    bytesStored: null,
    license: 'Apache-2.0 (owned public catalog metadata; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('app-store-sync', 'CloudSiteApp', 'site_key', 'repo', 'A site, marketplace entry, open-business blueprint (read-only), or public bot profile published on itonami.cloud.'),
      ot('app-store-sync', 'StoreCatalogApp', 'package_id', 'display_name', 'An Android package from the awai-os signed store catalog, live store.itonami.app manifest, or Catalog.java allowlist.'),
      ot('app-store-sync', 'AppCorrespondence', 'mapping_id', 'relation_type', 'A deterministic correspondence row linking store packages and itonami.cloud entries (exact-match, classification-only, handover-pair, store-only, cloud-only, allowlist-only).'),
      ot('app-store-sync', 'AppSyncDrift', 'drift_id', 'sync_status', 'Drift and expiry summary comparing live store.itonami.app against awai-os pointer-envelope.json and correspondence counts.'),
    ],
    linkTypes: [
      lt('correspondence-links-store-app', 'app-store-sync', 'AppCorrespondence', 'app-store-sync', 'StoreCatalogApp', 'links-store-app', 'observed'),
      lt('correspondence-links-cloud-site', 'app-store-sync', 'AppCorrespondence', 'app-store-sync', 'CloudSiteApp', 'links-cloud-site', 'observed'),
      lt('store-app-handover-target', 'app-store-sync', 'StoreCatalogApp', 'app-store-sync', 'StoreCatalogApp', 'hands-over-to', 'observed'),
      lt('drift-summarizes-correspondence', 'app-store-sync', 'AppSyncDrift', 'app-store-sync', 'AppCorrespondence', 'summarizes', 'observed'),
    ],
    storagePlane: 'seeded-snapshot',
    queryability: 'live-snapshot',
    queryabilityReason: 'Verified snapshot synced from live itonami.cloud, store.itonami.app, and network-awai/awai-os (AWAI-3758 / AWAI-4412) served via /api/v1/app-store-sync and /ontology/v1/domains/app-store-sync/{objects,sql} with B2 latest pointer support, r2Used=false, and fail-closed unmeasured semantics.',
    basisCid: SEEDED_APP_STORE_SYNC_BASIS_CID,
    defaultSqlPreset: 'SELECT live_site_rev, repo_catalog_rev, live_site_expired, repo_pointer_expired, days_until_expiry, exact_match_count, classification_only_count, handover_pair_count FROM v_app_sync_drift',
  },
  {
    domainId: 'tokkyo',
    rid: 'ri.ontology.yataverse.domain.tokkyo',
    displayName: 'Patents (itonami-hirameki)',
    displayNameJa: '特許',
    description: 'Patent filings, their citations, expiry statistics by technical field, patent offices and primary sources. Catalogue metadata only: the snapshot is not reviewed yet, so no rows are published here, and it holds no full text.',
    sourceRepo: 'cloud-itonami/app-itonami-hirameki',
    sourceRef: 'data/hirameki-snapshot-v2.manifest.json@' + TOKKYO_SOURCE.commit,
    observedAt: TOKKYO_SOURCE.observedAt,
    entityCount: TOKKYO_SOURCE.entityCount,
    shardCount: null,
    bytesStored: TOKKYO_SOURCE.archiveBytes,
    license: 'Apache-2.0 (ontology and catalogue metadata; source records keep the terms of their patent office)',
    commercialOk: true,
    objectTypes: [
      ot('tokkyo', 'TokkyoShutsugan', 'shutsuganId', 'daiMei', 'A patent filing (metadata only).'),
      ot('tokkyo', 'TokkyoInyoHen', 'inyoHenId', 'kankeiKind', 'A citation from one filing to another.'),
      ot('tokkyo', 'TokkyoKaihoTokei', 'tokeiId', 'bunyaMeisho', 'Expiry statistics for one technical field.'),
      ot('tokkyo', 'TokkyoKankatsu', 'kankatsuCode', 'meisho', 'A patent jurisdiction and its office.'),
      ot('tokkyo', 'TokkyoGensen', 'gensenId', 'meisho', 'A primary source and its licence terms.'),
    ],
    linkTypes: [
      lt('tokkyo-gensen-shutsugan', 'tokkyo', 'TokkyoGensen', 'tokkyo', 'TokkyoShutsugan', 'has-filing', 'observed'),
      lt('tokkyo-shutsugan-inyo-out', 'tokkyo', 'TokkyoInyoHen', 'tokkyo', 'TokkyoShutsugan', 'cites-from', 'observed'),
      lt('tokkyo-kankatsu-gensen', 'tokkyo', 'TokkyoGensen', 'tokkyo', 'TokkyoKankatsu', 'belongs-to', 'observed'),
    ],
    storagePlane: 'metadata-receipt',
    queryability: 'metadata-only',
    queryabilityReason: 'The snapshot manifest says reviewStatus=' + TOKKYO_SOURCE.reviewStatus + ' and autoPublishAllowed=' + TOKKYO_SOURCE.autoPublishAllowed + ', so only its counts and content identifier are listed. Rows follow after a review.',
    basisCid: TOKKYO_SOURCE.manifestCid,
    defaultSqlPreset: 'SELECT shutsuganId, daiMei FROM TokkyoShutsugan ORDER BY shutsuganId LIMIT 20',
  },
  {
    domainId: 'intellectual-lineage',
    rid: 'ri.ontology.yataverse.domain.intellectual-lineage',
    displayName: 'Awai Network Intellectual Lineage (shisou-keifu)',
    displayNameJa: 'Awai Network 思想・哲学系譜',
    description: 'Intellectual lineage ontology spanning 14 traditions, 109 thinkers (incl. Core Five: Leibniz, Wiener, von Neumann, Whitehead, Bertrand Russell), 123 concepts, 114 primary sources, 51 pinned owned-repo artifacts, 100 thinker-to-thinker lineage edges, and 145 influence/gap edges (656 domain instances). Proposal-only (Data != Authority), zero influence percentages, and explicit evidenceStatus including gap-unreferenced-in-repos (AWAI-4704).',
    sourceRepo: 'network-awai/network-awai-apex',
    sourceRef: 'ontology/domains/intellectual-lineage.kotoba@220622ea0d3fc542254be2e84fc36abe62fe145c',
    observedAt: '2026-12-27T12:03:46.310Z',
    entityCount: 656,
    shardCount: null,
    bytesStored: 2358791,
    license: 'Apache-2.0 (ontology and bibliographic metadata; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('intellectual-lineage', 'ShisouKeifu', 'keifuId', 'nameEn', 'Tradition or school of thought with optional parent tradition hierarchy (14 rows).'),
      ot('intellectual-lineage', 'Shisouka', 'shisoukaId', 'nameEn', 'Thinker node with Core Five flag, audited owned-repo mention count, evidence status, and disambiguation limit (109 rows).'),
      ot('intellectual-lineage', 'ShisouGainen', 'gainenId', 'titleEn', 'Concept authored or formalized by a thinker with an explicit non-inference boundary (123 rows).'),
      ot('intellectual-lineage', 'ShisouShutten', 'shuttenId', 'title', 'Primary bibliographic source for a thinker with checked verification status (114 rows).'),
      ot('intellectual-lineage', 'AwaiSeikabutsu', 'seikabutsuId', 'title', 'Owned-organization repository artifact pinned to a verified 40-char commit SHA (51 rows).'),
      ot('intellectual-lineage', 'ShisoukaKankei', 'skankeiId', 'relationKind', 'Directed thinker-to-thinker lineage edge for SQL graph JOIN queries (100 rows).'),
      ot('intellectual-lineage', 'EikyoKankei', 'kankeiId', 'relationKind', 'Influence, explicit reference, formalization, proposed correspondence, or gap edge connecting thinkers/concepts to Awai artifacts (145 rows).'),
    ],
    linkTypes: [
      lt('keifu-parent', 'intellectual-lineage', 'ShisouKeifu', 'intellectual-lineage', 'ShisouKeifu', 'parent-tradition', 'observed'),
      lt('shisouka-keifu', 'intellectual-lineage', 'Shisouka', 'intellectual-lineage', 'ShisouKeifu', 'primary-tradition', 'observed'),
      lt('gainen-shisouka', 'intellectual-lineage', 'ShisouGainen', 'intellectual-lineage', 'Shisouka', 'authored-by', 'observed'),
      lt('shutten-shisouka', 'intellectual-lineage', 'ShisouShutten', 'intellectual-lineage', 'Shisouka', 'primary-source-of', 'observed'),
      lt('skankei-from-shisouka', 'intellectual-lineage', 'ShisoukaKankei', 'intellectual-lineage', 'Shisouka', 'from-thinker', 'observed'),
      lt('skankei-to-shisouka', 'intellectual-lineage', 'ShisoukaKankei', 'intellectual-lineage', 'Shisouka', 'to-thinker', 'observed'),
      lt('eikyo-shisouka', 'intellectual-lineage', 'EikyoKankei', 'intellectual-lineage', 'Shisouka', 'references-thinker', 'observed'),
      lt('eikyo-gainen', 'intellectual-lineage', 'EikyoKankei', 'intellectual-lineage', 'ShisouGainen', 'references-concept', 'observed'),
      lt('eikyo-seikabutsu', 'intellectual-lineage', 'EikyoKankei', 'intellectual-lineage', 'AwaiSeikabutsu', 'targets-artifact', 'observed'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Persisted on Backblaze B2 (r2Used=false, fullTextBytesHeld=0, verified signed receiptCid bafyreig7aqupsm67y6i4htqbfvthqfqepkzvxa4u5oqidyldxi3zmbzvoe) as yataverse.ontology.snapshot/v1 from network-awai/network-awai-apex@220622ea0d3fc542254be2e84fc36abe62fe145c; all 11 tables (656 domain instances across 7 classes plus 4 metadata tables) and 9 FK JOINs verified live on POST https://yataverse.com/ontology/sql and viewable via /ontology/viewer?cid=bafyreicxszjjc4vym3ngm2fwejjg3cu7vvr37fwamnmar6hjb3gtauuhaa.',
    basisCid: 'bafyreicxszjjc4vym3ngm2fwejjg3cu7vvr37fwamnmar6hjb3gtauuhaa',
    defaultSqlPreset: 'SELECT shisoukaId, nameEn, nameJa, primaryKeifuId, isCoreFive, repoMentionCount, evidenceStatus FROM Shisouka ORDER BY repoMentionCount DESC, shisoukaId LIMIT 25',
  },
  {
    domainId: 'realtime-telemetry',
    rid: 'ri.ontology.yataverse.domain.realtime-telemetry',
    displayName: 'Real-Time Earth & Space Telemetry',
    displayNameJa: 'リアルタイム地球・宇宙観測',
    description: 'Live US Government public-domain telemetry collected edge-side into typed :realtime/* ontology objects and links (USGS earthquakes, NASA EONET natural events, NOAA SWPC space weather, CelesTrak orbital stations) with immutable 2-pin /ipfs fallback and zero external browser hosts (AWAI-4754).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/realtime/realtime-telemetry-ontology.mts',
    observedAt: REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.observedAt,
    entityCount: REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.objectCount,
    shardCount: 1,
    bytesStored: REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.compressedBytes,
    license: 'Public Domain (US Government — USGS, NASA EONET, NOAA SWPC, NASA/USSPACECOM via CelesTrak)',
    commercialOk: true,
    objectTypes: [
      { ...ot('realtime-telemetry', 'SeismicEvent', 'id', 'title', 'Live M2.5+ earthquake (:realtime/SeismicEvent) from US Geological Survey 24h GeoJSON feed.'), kotobaType: ':realtime/SeismicEvent' },
      { ...ot('realtime-telemetry', 'EarthEvent', 'id', 'title', 'Open natural hazard event (:realtime/EarthEvent) from NASA EONET v3 API.'), kotobaType: ':realtime/EarthEvent' },
      { ...ot('realtime-telemetry', 'SpaceWeatherObservation', 'id', 'gScale', 'Planetary Kp, G-scale, solar wind speed/density, and GOES X-ray flux (:realtime/SpaceWeatherObservation) from NOAA SWPC.'), kotobaType: ':realtime/SpaceWeatherObservation' },
      { ...ot('realtime-telemetry', 'OrbitalStation', 'id', 'name', 'Orbital station GP elements and propagated sub-satellite position (:realtime/OrbitalStation) via CelesTrak.'), kotobaType: ':realtime/OrbitalStation' },
    ],
    linkTypes: [
      { ...lt('realtime-near-hub', 'realtime-telemetry', 'SeismicEvent', 'geospatial', 'GeoFeature', 'near-hub', 'observed'), kotobaLinkType: ':realtime/near-hub' },
      { ...lt('realtime-earth-near-hub', 'realtime-telemetry', 'EarthEvent', 'geospatial', 'GeoFeature', 'near-hub', 'observed'), kotobaLinkType: ':realtime/near-hub' },
      { ...lt('realtime-space-weather-affects-scale', 'realtime-telemetry', 'SpaceWeatherObservation', 'realtime-telemetry', 'OrbitalStation', 'affects-scale', 'observed'), kotobaLinkType: ':realtime/affects-scale' },
      { ...lt('realtime-orbits-over', 'realtime-telemetry', 'OrbitalStation', 'aviation', 'Airport', 'orbits-over', 'observed'), kotobaLinkType: ':realtime/orbits-over' },
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-indexed',
    queryabilityReason: 'Live edge-collected via GET /ontology/v1/realtime/snapshot (180s stateless caches.default TTL, optional ?scale=L0|L1|L2 and ?mode=pinned) backed by verified immutable 2-pin /ipfs fallback block (b2BackedOnly=true, r2Used=false, externalBrowserHostsRequired=[]).',
    basisCid: REALTIME_SNAPSHOT_MANIFEST.pinnedFallback.cid,
    defaultSqlPreset: 'SELECT id, title, magnitude, nearestHubId, nearestHubDistanceKm FROM SeismicEvent ORDER BY magnitude DESC LIMIT 20',
  },
  {
    domainId: 'jinbutsu-chishiki',
    rid: 'ri.ontology.yataverse.domain.jinbutsu-chishiki',
    displayName: 'Contemporary Public Figures (jinbutsu-chishiki)',
    displayNameJa: '現代人物・組織知識',
    description: 'Contemporary public figures ontology (Wave 3, AWAI-5112) across 1 primary snapshot plus 12 extension shards (13 Backblaze B2 CARv1 snapshots, 11,854 domain instances total; 3,165 in primary): 8 domains (JinbutsuBunya), 2,174 public figures (Jinbutsu; 2,115/2,116 = 99.95% Wikidata P2218 coverage), 1,055 organizations (Soshiki), 1,265 affiliations (ShozokuKankei), 451 attributed factoids (EikyoFactoid, incl. 33 AWAI-4704 crosswalk edges and +182 P737 edges), 2,175 primary sources (JinbutsuShutten), 15 academic and macro wealth-demographics foundations (KenkyuKonkyo), 2,311 multi-point disclosed net-worth snapshots (KouhyouShisanFactoid, 118 multi-point holders; anomalous 0018/0024 dates sanitized to unknown), and 2,400 bitemporal timeline events (JinbutsuJireki). Proposal-only (Data != Authority), piiExcluded=true, fullTextBytesHeld=0, and zero influence percentages, rankings, or psychometric scores (ADR-0022, AWAI-4546, AWAI-4760, AWAI-5028, AWAI-5112).',
    sourceRepo: 'network-awai/network-awai-apex',
    sourceRef: 'ontology/domains/jinbutsu-chishiki.kotoba@2fafc7a36c7678ec00d03411e22cae0c61ee5825',
    observedAt: '2027-01-01T01:48:53.791Z',
    entityCount: 11854,
    shardCount: null,
    bytesStored: 37048000,
    license: 'Apache-2.0 (ontology and public bibliographic/factoid metadata; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('jinbutsu-chishiki', 'JinbutsuBunya', 'bunyaId', 'nameEn', 'Domain or category for contemporary public figures with optional parent hierarchy (8 rows).'),
      ot('jinbutsu-chishiki', 'Jinbutsu', 'jinbutsuId', 'nameEn', 'Contemporary public figure profile with primary role, evidence status, non-inference limit, and optional AWAI-4704 Shisouka crosswalk (2,174 rows across 13 snapshots).'),
      ot('jinbutsu-chishiki', 'Soshiki', 'soshikiId', 'nameEn', 'Organization entity record across startup, bigtech, vc-fund, university, research-lab, foundation, and media categories (1,055 rows across 13 snapshots).'),
      ot('jinbutsu-chishiki', 'ShozokuKankei', 'shozokuId', 'roleKind', 'Attributed affiliation, founding, or investment factoid connecting Jinbutsu to Soshiki with bitemporal bounds (1,265 rows across 13 snapshots).'),
      ot('jinbutsu-chishiki', 'EikyoFactoid', 'factoidId', 'relationKind', 'Attributed influence or relation factoid linking figures, works/concepts, and AWAI-4704 Shisouka crosswalks with zero percentages or scores (451 rows across 13 snapshots).'),
      ot('jinbutsu-chishiki', 'JinbutsuShutten', 'shuttenId', 'title', 'Verified primary source record for a public figure with publication/retrieval dates (2,175 rows across 13 snapshots).'),
      ot('jinbutsu-chishiki', 'KenkyuKonkyo', 'kenkyuId', 'title', 'Verified academic research and macro wealth-demographics foundation grounding prosopography, VC networks, social contagion, and privacy boundaries (15 rows).'),
      ot('jinbutsu-chishiki', 'KouhyouShisanFactoid', 'shisanId', 'wealthBand', 'Multi-point disclosed public net-worth snapshot (Wikidata P2218/P585) with tiered wealthBand and zero rankings (2,311 rows across 13 snapshots; 118 multi-point holders).'),
      ot('jinbutsu-chishiki', 'JinbutsuJireki', 'jirekiId', 'eventKind', 'Bitemporal chronological timeline event uniting career, wealth, and attributed statements (2,400 rows across 13 snapshots).'),
    ],
    linkTypes: [
      lt('bunya-parent', 'jinbutsu-chishiki', 'JinbutsuBunya', 'jinbutsu-chishiki', 'JinbutsuBunya', 'parent-domain', 'observed'),
      lt('jinbutsu-bunya', 'jinbutsu-chishiki', 'Jinbutsu', 'jinbutsu-chishiki', 'JinbutsuBunya', 'primary-domain', 'observed'),
      lt('shozoku-jinbutsu', 'jinbutsu-chishiki', 'ShozokuKankei', 'jinbutsu-chishiki', 'Jinbutsu', 'affiliation-figure', 'observed'),
      lt('shozoku-soshiki', 'jinbutsu-chishiki', 'ShozokuKankei', 'jinbutsu-chishiki', 'Soshiki', 'affiliation-organization', 'observed'),
      lt('factoid-from-jinbutsu', 'jinbutsu-chishiki', 'EikyoFactoid', 'jinbutsu-chishiki', 'Jinbutsu', 'from-figure', 'observed'),
      lt('factoid-to-jinbutsu', 'jinbutsu-chishiki', 'EikyoFactoid', 'jinbutsu-chishiki', 'Jinbutsu', 'to-figure', 'observed'),
      lt('shutten-jinbutsu', 'jinbutsu-chishiki', 'JinbutsuShutten', 'jinbutsu-chishiki', 'Jinbutsu', 'primary-source-of', 'observed'),
      lt('shisan-jinbutsu', 'jinbutsu-chishiki', 'KouhyouShisanFactoid', 'jinbutsu-chishiki', 'Jinbutsu', 'wealth-figure', 'observed'),
      lt('jireki-jinbutsu', 'jinbutsu-chishiki', 'JinbutsuJireki', 'jinbutsu-chishiki', 'Jinbutsu', 'timeline-figure', 'observed'),
      lt('jireki-soshiki', 'jinbutsu-chishiki', 'JinbutsuJireki', 'jinbutsu-chishiki', 'Soshiki', 'timeline-organization', 'observed'),
      lt('jinbutsu-crosswalks-shisouka', 'jinbutsu-chishiki', 'Jinbutsu', 'intellectual-lineage', 'Shisouka', 'crosswalks-to', 'observed'),
      lt('factoid-crosswalks-shisouka', 'jinbutsu-chishiki', 'EikyoFactoid', 'intellectual-lineage', 'Shisouka', 'crosswalks-to', 'observed'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Persisted on Backblaze B2 (r2Used=false, fullTextBytesHeld=0, piiExcluded=true, primary verified signed receiptCid bafyreieqwrhvjb5dhinmbes6iyiga4c2xpmeqicjoqhrv5kqediuh2tuye) as yataverse.ontology.snapshot/v1 with bounded packed RDF quads from network-awai/network-awai-apex@2fafc7a36c7678ec00d03411e22cae0c61ee5825; primary holds 3,165 instances (all 13 tables and 10 FK JOINs verified live on POST https://yataverse.com/ontology/sql; viewable via /ontology/viewer?cid=bafyreigwts3bq4ku7e4n4s25imcotxmbjftreoxzq6r2ek26vgx2kejy5e) plus 12 extension shards (8,689 instances; 11,854 total, 37,048,000 CAR bytes) verified live in ontology/kotoba-domains/jinbutsu-chishiki-wave3-shards.json.',
    basisCid: 'bafyreigwts3bq4ku7e4n4s25imcotxmbjftreoxzq6r2ek26vgx2kejy5e',
    defaultSqlPreset: 'SELECT jinbutsuId, nameEn, nameJa, primaryRole, primaryBunyaId, lineageShisoukaId, evidenceStatus FROM Jinbutsu ORDER BY jinbutsuId LIMIT 25',
  },
  {
    domainId: 'tokyo-station-twin',
    rid: 'ri.ontology.yataverse.domain.tokyo-station-twin',
    displayName: 'Tokyo Station 3D Street & Urban Ontology',
    displayNameJa: '東京駅・丸の内 3D 街路・工事・調達・法令ツイン',
    description: 'Two-stage Sub-Earth digital twin for Tokyo Station / Marunouchi / Yaesu (L-1 City corridors, L-2 PLATEAU 3D buildings, L-3 PII-redacted street objects, L-4 7-hop semantic graph connecting construction, procurement, UNSPSC v26, 12 NTA-verified public corporations, and 5 e-Gov LawIds incl. Road Traffic Act Art. 77). Strict observed vs hypothesis epistemic separation and zero external runtime APIs (AWAI-4800).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/sub-earth/tokyo-station-manifest.mts',
    observedAt: TOKYO_STATION_SUB_EARTH_MANIFEST.observedAt,
    entityCount: TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.reduce((acc, t) => acc + t.featureCount, 0),
    shardCount: TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.length,
    bytesStored: TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.reduce((acc, t) => acc + t.compressedBytes, 0),
    license: 'Public Official Metadata / CC BY 4.0 PLATEAU / e-Gov Law / NTA Corporate Number (commercialOk, piiExcluded=true)',
    commercialOk: true,
    objectTypes: [
      { ...ot('tokyo-station-twin', 'Building', 'buildingId', 'nameJa', 'PLATEAU LOD2 3D building footprint (:geo/Building) in Tokyo Station / Marunouchi / Otemachi / Yaesu.'), kotobaType: ':geo/Building' },
      { ...ot('tokyo-station-twin', 'RoadSegment', 'segmentId', 'nameJa', 'Named arterial road segment (:geo/RoadSegment) such as Gyoko-dori, Marunouchi Naka-dori, and Sotobori-dori.'), kotobaType: ':geo/RoadSegment' },
      { ...ot('tokyo-station-twin', 'TrafficSign', 'signId', 'labelJa', 'Regulatory or roadwork traffic sign (:geo/TrafficSign) grounded in Road Traffic Act Art. 4.'), kotobaType: ':geo/TrafficSign' },
      { ...ot('tokyo-station-twin', 'ConstructionSite', 'siteId', 'labelJa', 'Active public/redevelopment construction site (:kensetsu/ConstructionSite) with permit references and time bounds.'), kotobaType: ':kensetsu/ConstructionSite' },
      { ...ot('tokyo-station-twin', 'HeavyEquipment', 'equipmentId', 'labelJa', 'Street-view CV detected heavy equipment hypothesis (:supply/HeavyEquipment); never auto-promoted to observed.'), kotobaType: ':supply/HeavyEquipment' },
      { ...ot('tokyo-station-twin', 'CommodityUnspsc', 'unspscCode', 'labelJa', '4-tier UNSPSC v26 construction/equipment commodity class (:unspsc/Commodity).'), kotobaType: ':unspsc/Commodity' },
      { ...ot('tokyo-station-twin', 'StatuteArticle', 'articleId', 'labelJa', 'Official e-Gov Japanese statute article (:legal/StatuteArticle) incl. Road Traffic Act Art. 77, Road Act Art. 32, Building Standards Act Art. 6/48.'), kotobaType: ':legal/StatuteArticle' },
      { ...ot('tokyo-station-twin', 'Tender', 'tenderId', 'labelJa', 'Public procurement tender reference (:gyosei/Tender) linking agencies, contractors, and materials.'), kotobaType: ':gyosei/Tender' },
    ],
    linkTypes: [
      { ...lt('tokyo-bldg-in-geospatial', 'tokyo-station-twin', 'Building', 'geospatial', 'GeoFeature', 'located-in', 'observed'), kotobaLinkType: ':geo/located-in' },
      { ...lt('tokyo-bldg-operated-by-corp', 'tokyo-station-twin', 'Building', 'corporate', 'CorporateEntity', 'operated-by', 'observed'), kotobaLinkType: ':corp/operated-by' },
      { ...lt('tokyo-tender-in-gyosei', 'tokyo-station-twin', 'Tender', 'government', 'Tender', 'classified-in', 'schema-bridge'), kotobaLinkType: ':gyosei/classified-in' },
      { ...lt('tokyo-statute-in-legal', 'tokyo-station-twin', 'StatuteArticle', 'legal', 'Statute', 'article-of', 'schema-bridge'), kotobaLinkType: ':legal/article-of' },
      { ...lt('tokyo-commodity-cites-tokkyo', 'tokyo-station-twin', 'CommodityUnspsc', 'tokkyo', 'TokkyoShutsugan', 'related-patent', 'schema-bridge'), kotobaLinkType: ':tokkyo/related-patent' },
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-indexed',
    queryabilityReason: '4 immutable 2-pin /ipfs/<cid> tiles (<30 KiB gz each) served via GET /ontology/v1/sub-earth/tiles-manifest (strict L0..L4 -> 0 tiles) and on-demand 7-hop traversal via GET /ontology/v1/sub-earth/object/:rid (b2BackedOnly=true, r2Used=false, zero DO migrations, zero external runtime hosts).',
    basisCid: TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.find((t) => t.id === 'tokyo-l4-semantic-graph')!.cid,
    defaultSqlPreset: 'SELECT rid, labelJa, kotobaType, domain, epistemicStatus FROM SubEarthNode ORDER BY domain, rid LIMIT 25',
  },
  {
    domainId: 'keiji-tetsuzuki',
    rid: 'ri.ontology.yataverse.domain.keiji-tetsuzuki',
    displayName: 'Japanese Criminal Procedure (keiji-tetsuzuki v3)',
    displayNameJa: '刑事手続・犯罪捜査規範・国際共助',
    description: 'Procedural ontology covering 15 classes (256 instances): Japanese public organs (Kikan 20), misnomers (Gosho 1), filings (Moushide 9), contact desks (Madoguchi 14), stages (Dankai 12), branches (Bunki 17), international MLA/ICPO routes (KokusaiKeiro 8), assistance conditions (KyojoJoken 15), treaties (Joyaku 11), situation modifiers (JokyoJoken 8), KihanKisoku (43 paraphrased articles), appendix forms (BetsukiYoshiki 2), related statutes (KanrenHorei 38), primary sources (Shutten 42), and 16 honestly recorded Mikakunin gaps. Proposal-only, fullTextBytesHeld=0, piiExcluded=true (JUN-1870 / JUN-1893).',
    sourceRepo: 'network-awai/network-awai-apex',
    sourceRef: 'ontology/domains/keiji-tetsuzuki.kotoba@1529477a8d82a30113d2f4e158bc35ada44338f1',
    observedAt: '2026-12-24T22:01:31.354Z',
    entityCount: 256,
    shardCount: null,
    bytesStored: 1229682,
    license: 'Apache-2.0 (ontology and paraphrased statutory references; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('keiji-tetsuzuki', 'Shutten', 'shuttenId', 'shiryoMei', 'Official public source (42 rows).'),
      ot('keiji-tetsuzuki', 'Kikan', 'kikanId', 'meisho', 'Public organ or unit on a criminal-referral route (20 rows).'),
      ot('keiji-tetsuzuki', 'Gosho', 'goshoId', 'hyoki', 'Common misnomer mapped to official organ (1 row).'),
      ot('keiji-tetsuzuki', 'Moushide', 'moushideId', 'meisho', 'Kind of filing or request (9 rows).'),
      ot('keiji-tetsuzuki', 'Madoguchi', 'madoguchiId', 'meisho', 'Official public contact point (14 rows).'),
      ot('keiji-tetsuzuki', 'Dankai', 'dankaiId', 'meisho', 'Procedure stage from preservation to trial/MLA (12 rows).'),
      ot('keiji-tetsuzuki', 'Bunki', 'bunkiId', 'meisho', 'Decision branch outcome (17 rows).'),
      ot('keiji-tetsuzuki', 'KokusaiKeiro', 'keiroId', 'meisho', 'International evidence or extradition route (8 rows).'),
      ot('keiji-tetsuzuki', 'KyojoJoken', 'jokenId', 'shubetsu', 'Assistance condition or refusal ground (15 rows).'),
      ot('keiji-tetsuzuki', 'Joyaku', 'joyakuId', 'meisho', 'Applicable treaty or agreement (11 rows).'),
      ot('keiji-tetsuzuki', 'JokyoJoken', 'jokyoId', 'meisho', 'Situational route modifier (8 rows).'),
      ot('keiji-tetsuzuki', 'Mikakunin', 'mikakuninId', 'koumoku', 'Honestly recorded open gap or unconfirmed item (16 rows).'),
      ot('keiji-tetsuzuki', 'KihanKisoku', 'kisokuId', 'joubun', 'Paraphrased article of Criminal Investigation Norms (43 rows).'),
      ot('keiji-tetsuzuki', 'BetsukiYoshiki', 'yoshikiId', 'meisho', 'Referenced appendix form metadata without image copy (2 rows).'),
      ot('keiji-tetsuzuki', 'KanrenHorei', 'kanrenId', 'horeiMei', 'Paraphrased article of related statute (38 rows).'),
    ],
    linkTypes: [
      lt('kt-madoguchi-kikan', 'keiji-tetsuzuki', 'Madoguchi', 'keiji-tetsuzuki', 'Kikan', 'hosted-by', 'observed'),
      lt('kt-gosho-kikan', 'keiji-tetsuzuki', 'Gosho', 'keiji-tetsuzuki', 'Kikan', 'official-organ', 'observed'),
      lt('kt-bunki-dankai', 'keiji-tetsuzuki', 'Bunki', 'keiji-tetsuzuki', 'Dankai', 'belongs-to-stage', 'observed'),
      lt('kt-joken-keiro', 'keiji-tetsuzuki', 'KyojoJoken', 'keiji-tetsuzuki', 'KokusaiKeiro', 'applies-to-route', 'observed'),
      lt('keiji-kanren-horei-in-legal', 'keiji-tetsuzuki', 'KanrenHorei', 'legal', 'Statute', 'references-statute', 'schema-bridge'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Persisted on Backblaze B2 (r2Used=false, piiExcluded=true, fullTextBytesHeld=0, verified signed receiptCid bafyreievhib3pyf2io4lvyh2vuooe4fv2uq4e6u5yp4tkjobvcotqoluxe) from network-awai/network-awai-apex@1529477a8d82a30113d2f4e158bc35ada44338f1; all 15 class tables (256 instances, 16 Mikakunin gaps), 4 metadata tables, and 4 FK JOINs verified live on POST https://yataverse.com/ontology/sql.',
    basisCid: 'bafyreidb35huaxltuwgfceypefrs6jwsnabbda56c6qdvdqsnvze3ytcpq',
    defaultSqlPreset: 'SELECT kikanId, meisho, shubetsu FROM Kikan ORDER BY kikanId LIMIT 25',
  },
  {
    domainId: 'kokusai-cyber-sousa',
    rid: 'ri.ontology.yataverse.domain.kokusai-cyber-sousa',
    displayName: 'International Cybercrime & MLA (kokusai-cyber-sousa osdk.v2)',
    displayNameJa: '国際サイバー捜査・MLA 中央当局',
    description: 'Wave 2 cross-border cybercrime investigation and mutual legal assistance ontology (462 instances across 7 classes): 30 jurisdictions (KuniCoverage), 121 investigation agencies (SousaKikan), 58 official reporting portals (ShinkokuMadoguchi), 22 MLA central authorities (KyojoChuoTokyoku), 4 multilateral networks (KokusaiNettowaku: INTERPOL, Europol EC3, Budapest Art. 35, G7 24/7), 187 primary sources (Shutten), and 40 honestly recorded Mikakunin gaps. L0 3D _GlobeView projection (/ontology/map?layer=domains&domain=kokusai-cyber-sousa) tags all 30 coordinates as approximate-centroid with zero street addresses. Private persons never request MLA directly (JUN-1872 / JUN-1893).',
    sourceRepo: 'network-awai/network-awai-apex',
    sourceRef: 'ontology/domains/kokusai-cyber-sousa.kotoba@8c6846ac01d0dfb4a15aed64a1913b9662961eae',
    observedAt: '2026-12-27T11:46:12.030Z',
    entityCount: 462,
    shardCount: null,
    bytesStored: 1556562,
    license: 'Apache-2.0 (public institutional coverage metadata; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('kokusai-cyber-sousa', 'Shutten', 'shuttenId', 'shiryoMei', 'Official public source (187 rows).'),
      ot('kokusai-cyber-sousa', 'KuniCoverage', 'kokkaId', 'meishoEn', 'World coverage denominator entry per jurisdiction with UN baseline flag (30 rows).'),
      ot('kokusai-cyber-sousa', 'SousaKikan', 'kikanId', 'meishoEn', 'Cybercrime investigation agency, bureau, or unit (121 rows).'),
      ot('kokusai-cyber-sousa', 'ShinkokuMadoguchi', 'madoguchiId', 'meisho', 'Official public reporting portal or hotline (58 rows).'),
      ot('kokusai-cyber-sousa', 'KyojoChuoTokyoku', 'tokyokuId', 'kankatsu', 'MLA central authority per jurisdiction (22 rows).'),
      ot('kokusai-cyber-sousa', 'KokusaiNettowaku', 'nettowakuId', 'meishoEn', 'Multilateral network supporting agencies (4 rows).'),
      ot('kokusai-cyber-sousa', 'Mikakunin', 'mikakuninId', 'koumoku', 'Honestly recorded open gap or unconfirmed agency item (40 rows).'),
    ],
    linkTypes: [
      lt('ks-madoguchi-kikan', 'kokusai-cyber-sousa', 'ShinkokuMadoguchi', 'kokusai-cyber-sousa', 'SousaKikan', 'operated-by', 'observed'),
      lt('ks-tokyoku-kikan', 'kokusai-cyber-sousa', 'KyojoChuoTokyoku', 'kokusai-cyber-sousa', 'SousaKikan', 'designated-authority', 'observed'),
      lt('ks-kikan-joui', 'kokusai-cyber-sousa', 'SousaKikan', 'kokusai-cyber-sousa', 'SousaKikan', 'parent-agency', 'observed'),
      lt('kokusai-kuni-in-sekai', 'kokusai-cyber-sousa', 'KuniCoverage', 'sekai', 'Country', 'maps-to-country', 'schema-bridge'),
      lt('kokusai-mla-relates-keiji', 'kokusai-cyber-sousa', 'KyojoChuoTokyoku', 'keiji-tetsuzuki', 'KokusaiKeiro', 'relates-to-mla-route', 'observed'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Persisted on Backblaze B2 (r2Used=false, piiExcluded=true, fullTextBytesHeld=0, verified signed receiptCid bafyreiehbgrlm7xi4a2r2yliifgetmergph62kve4diavtmi347la42gjq) from network-awai/network-awai-apex@8c6846ac01d0dfb4a15aed64a1913b9662961eae; all 7 class tables (462 instances, 40 Mikakunin gaps), 4 metadata tables, and 3 FK JOINs verified live on POST https://yataverse.com/ontology/sql. Interactive L0 3D _GlobeView shard pinned at /ontology/map?layer=domains&domain=kokusai-cyber-sousa.',
    basisCid: 'bafyreial4iwte5s7m27spkjfgn2wdwvlaplgzvcob62if63choiq2k6674',
    defaultSqlPreset: 'SELECT kokkaId, meishoEn, chiiki, wave, status, inUnBaseline FROM KuniCoverage ORDER BY wave, kokkaId LIMIT 30',
  },
  {
    domainId: 'keishicho-sosa-twin',
    rid: 'ri.ontology.yataverse.domain.keishicho-sosa-twin',
    displayName: 'Keishicho Sosa Twin (osdk.v2)',
    displayNameJa: '警視庁・捜査機関デジタルツイン',
    description: 'Institutional directory and statutory power-dynamics digital twin for Tokyo Metropolitan Police Department (MPD) and oversight bodies (380 instances across 10 classes): 102 official police stations, 78 organizations (SoshikiBusho reflecting 2025-2026 reorganizations), 43 procedural edges, 9 offence domains, 21 statutory office slots (YakuwariShoku, zero personal officer names), 44 authority/veto edges (KengenLink: 42 observed, 2 hypothesis), 22 official phone directory entries (MadoguchiDenwa), 4 reorganization snapshots (ReorgSnapshot), 46 observed primary sources, and 11 honestly recorded Mikakunin gaps. Interactive UI at /ontology/keishicho and L0 3D _GlobeView summary anchors at /ontology/map?layer=domains&domain=keishicho-sosa-twin (JUN-1880 / JUN-1893).',
    sourceRepo: 'network-awai/network-awai-apex',
    sourceRef: 'ontology/domains/keishicho-sosa-twin.kotoba@1c7e9d1e48b8aedf3793ca9299e25663f4513f01',
    observedAt: '2026-12-29T11:12:18.140Z',
    entityCount: 380,
    shardCount: null,
    bytesStored: 1555532,
    license: 'Apache-2.0 (official public institutional directory metadata; zero personal names; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('keishicho-sosa-twin', 'Shutten', 'shuttenId', 'shiryoMei', 'Official public primary HTTPS source (46 rows, all observed).'),
      ot('keishicho-sosa-twin', 'SoshikiBusho', 'bushoId', 'meisho', 'National, Tokyo oversight, MPD, prosecutor, court, and inquest unit (78 rows).'),
      ot('keishicho-sosa-twin', 'Keisatsusho', 'stationId', 'meisho', 'Official MPD police station across 10 aspect HQs (102 rows).'),
      ot('keishicho-sosa-twin', 'JikenBunya', 'bunyaId', 'meisho', 'Incident/offence domain routing to lead divisions and prosecutors (9 rows).'),
      ot('keishicho-sosa-twin', 'TetsuzukiEdge', 'edgeId', 'edgeKind', 'Directed command/referral/MLA-relay procedural edge (43 rows).'),
      ot('keishicho-sosa-twin', 'YakuwariShoku', 'shokuId', 'meisho', 'Statutory office role slot only; zero personal names (21 rows).'),
      ot('keishicho-sosa-twin', 'KengenLink', 'kengenId', 'powerKind', 'Typed authority, hard-veto, buffer, or relay edge between statutory roles (44 rows).'),
      ot('keishicho-sosa-twin', 'MadoguchiDenwa', 'denwaId', 'meisho', 'Official published HQ and consultation phone directory entry (22 rows).'),
      ot('keishicho-sosa-twin', 'ReorgSnapshot', 'reorgId', 'meisho', 'Verified 2025-2026 MPD statutory reorganization snapshot (4 rows).'),
      ot('keishicho-sosa-twin', 'Mikakunin', 'mikakuninId', 'koumoku', 'Honestly recorded open gap, catalog lag, or draft proposal (11 rows).'),
    ],
    linkTypes: [
      lt('mpd-parent-busho', 'keishicho-sosa-twin', 'SoshikiBusho', 'keishicho-sosa-twin', 'SoshikiBusho', 'parent-busho', 'observed'),
      lt('mpd-keisatsusho-homen', 'keishicho-sosa-twin', 'Keisatsusho', 'keishicho-sosa-twin', 'SoshikiBusho', 'supervised-by-homen', 'observed'),
      lt('mpd-edge-from', 'keishicho-sosa-twin', 'TetsuzukiEdge', 'keishicho-sosa-twin', 'SoshikiBusho', 'edge-from', 'observed'),
      lt('mpd-edge-to', 'keishicho-sosa-twin', 'TetsuzukiEdge', 'keishicho-sosa-twin', 'SoshikiBusho', 'edge-to', 'observed'),
      lt('mpd-shoku-busho', 'keishicho-sosa-twin', 'YakuwariShoku', 'keishicho-sosa-twin', 'SoshikiBusho', 'hosted-by-busho', 'observed'),
      lt('mpd-kengen-from', 'keishicho-sosa-twin', 'KengenLink', 'keishicho-sosa-twin', 'YakuwariShoku', 'power-from', 'observed'),
      lt('mpd-kengen-to', 'keishicho-sosa-twin', 'KengenLink', 'keishicho-sosa-twin', 'YakuwariShoku', 'power-to', 'observed'),
      lt('mpd-denwa-busho', 'keishicho-sosa-twin', 'MadoguchiDenwa', 'keishicho-sosa-twin', 'SoshikiBusho', 'operated-by-busho', 'observed'),
      lt('keishicho-relates-keiji-tetsuzuki', 'keishicho-sosa-twin', 'JikenBunya', 'keiji-tetsuzuki', 'Moushide', 'maps-to-procedure', 'observed'),
      lt('keishicho-relates-kokusai-cyber', 'keishicho-sosa-twin', 'SoshikiBusho', 'kokusai-cyber-sousa', 'SousaKikan', 'crosswalks-to-agency', 'observed'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Persisted on Backblaze B2 (r2Used=false, piiExcluded=true, fullTextBytesHeld=0, verified signed receiptCid bafyreifci2klienxyuf7kj3sicxutotnj7uauwa4zbo5khhcbdfx5fz4ba) from network-awai/network-awai-apex@1c7e9d1e48b8aedf3793ca9299e25663f4513f01; all 10 class tables (380 instances, 11 Mikakunin gaps), 4 metadata tables, and 8 FK JOINs verified live on POST https://yataverse.com/ontology/sql. Interactive UI at /ontology/keishicho and L0 3D _GlobeView anchors at /ontology/map?layer=domains&domain=keishicho-sosa-twin.',
    basisCid: 'bafyreibrn52gn7da456fc7sqzjkjeznjxwr5xb7wumyysr2perdnr3pldi',
    defaultSqlPreset: 'SELECT shokuId, meisho, bushoId, powerCategory, appointedById FROM YakuwariShoku ORDER BY powerCategory, shokuId LIMIT 25',
  },
  {
    domainId: 'shiteki-jinmyaku-e2ee',
    rid: 'ri.ontology.yataverse.domain.shiteki-jinmyaku-e2ee',
    displayName: 'E2EE Private Relationship Schema (shiteki-jinmyaku-e2ee)',
    displayNameJa: '私的人脈 E2EE スキーマ・ローカル JOIN 契約',
    description: 'Synthetic-only schema and access-control contract ontology (38 instances across 11 classes; zero real personal records, zero live keys): MarkingDef (5), OspRule (4), PspRule (6), DangoDelegationContract (3), KeyCustodyProfile (3), StorageProfile (2), PrivateContact (3 synthetic), BusinessCardRecord (2 synthetic), PrivateMeetingNote (2 synthetic), PrivateAffiliationLink (4 synthetic client-side JOIN edges), and 4 honestly recorded Mikakunin gaps. Interactive local JOIN simulator lives at /ontology/private-twin (JUN-1882 / JUN-1893).',
    sourceRepo: 'network-awai/network-awai-apex',
    sourceRef: 'ontology/domains/shiteki-jinmyaku-e2ee.kotoba@283e1193ea6de6e7c7731375cecfdf9b5b28d37b',
    observedAt: '2026-12-27T14:04:01.738Z',
    entityCount: 38,
    shardCount: null,
    bytesStored: 399225,
    license: 'Apache-2.0 (synthetic schema and policy contracts only; zero real PII; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      ot('shiteki-jinmyaku-e2ee', 'MarkingDef', 'markingId', 'label', 'Mandatory access marking definition bound to DEK pattern (5 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'OspRule', 'ospId', 'objectType', 'Fail-closed row-level Object Security Policy (4 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'PspRule', 'pspId', 'propertyName', 'Column-level Property Security Policy masking rule (6 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'DangoDelegationContract', 'delegationId', 'issuerDid', 'Scoped delegation receipt contract with fresh-root caveat (3 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'KeyCustodyProfile', 'custodyId', 'provider', 'OS-keystore and vault custody profile (3 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'StorageProfile', 'storageId', 'plane', 'Storage format contract for CARv1 and snapshot-v2 (2 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'PrivateContact', 'contactId', 'ownerDid', 'Synthetic contact envelope metadata only (3 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'BusinessCardRecord', 'cardId', 'publicOrgJoinKey', 'Synthetic business card envelope metadata only (2 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'PrivateMeetingNote', 'noteId', 'meetingDateIso', 'Synthetic meeting note envelope metadata only (2 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'PrivateAffiliationLink', 'linkId', 'targetDomain', 'Synthetic client-side JOIN edge to public domains (4 rows).'),
      ot('shiteki-jinmyaku-e2ee', 'Mikakunin', 'mikakuninId', 'koumoku', 'Honestly recorded open integration gap (4 rows).'),
    ],
    linkTypes: [
      lt('sj-contact-dek-marking', 'shiteki-jinmyaku-e2ee', 'PrivateContact', 'shiteki-jinmyaku-e2ee', 'MarkingDef', 'protected-by', 'observed'),
      lt('sj-card-contact', 'shiteki-jinmyaku-e2ee', 'BusinessCardRecord', 'shiteki-jinmyaku-e2ee', 'PrivateContact', 'card-of', 'observed'),
      lt('sj-note-contact', 'shiteki-jinmyaku-e2ee', 'PrivateMeetingNote', 'shiteki-jinmyaku-e2ee', 'PrivateContact', 'note-for', 'observed'),
      lt('sj-link-contact', 'shiteki-jinmyaku-e2ee', 'PrivateAffiliationLink', 'shiteki-jinmyaku-e2ee', 'PrivateContact', 'links-contact', 'observed'),
      lt('sj-storage-custody', 'shiteki-jinmyaku-e2ee', 'StorageProfile', 'shiteki-jinmyaku-e2ee', 'KeyCustodyProfile', 'uses-custody', 'observed'),
      lt('shiteki-local-join-keishicho', 'shiteki-jinmyaku-e2ee', 'PrivateAffiliationLink', 'keishicho-sosa-twin', 'Keisatsusho', 'local-join-anchor', 'schema-bridge'),
      lt('shiteki-local-join-kokusai', 'shiteki-jinmyaku-e2ee', 'PrivateAffiliationLink', 'kokusai-cyber-sousa', 'SousaKikan', 'local-join-anchor', 'schema-bridge'),
      lt('shiteki-local-join-keiji', 'shiteki-jinmyaku-e2ee', 'PrivateAffiliationLink', 'keiji-tetsuzuki', 'Kikan', 'local-join-anchor', 'schema-bridge'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Persisted on Backblaze B2 (r2Used=false, piiExcluded=true, fullTextBytesHeld=0, verified signed receiptCid bafyreiaijo6ett6eggk6sjh67mawwgcjmcn72kpz7kofgh6fyjveoswq7q) from network-awai/network-awai-apex@283e1193ea6de6e7c7731375cecfdf9b5b28d37b; synthetic schema & policy contracts only across 11 class tables (38 instances, 4 Mikakunin gaps), 4 metadata tables, and 5 FK JOINs verified live on POST https://yataverse.com/ontology/sql. Interactive local JOIN simulator at /ontology/private-twin.',
    basisCid: 'bafyreig64rkizsiweo3pvkvdnkchb5sjkrtkt24igxtle7fkft5oq3mb4e',
    defaultSqlPreset: 'SELECT ospId, objectType, requireOwnerOrDango, requiredMarkings FROM OspRule ORDER BY ospId LIMIT 20',
  },
  {
    domainId: 'tokyo-dynamic-mobility',
    rid: 'ri.ontology.yataverse.domain.tokyo-dynamic-mobility',
    displayName: 'Tokyo Dynamic Urban & Mobility Twin',
    displayNameJa: '東京駅 動的都市・気象・人流・交通・車種ツイン',
    description: '14-band seamless Sub-Earth bridge tiles (L0.5 orbital/atmosphere, L-0.5 Japan archipelago, L-1.5 central Tokyo wards & k>=15 flow meshes, L-2.5 underground passages & intersections) plus dynamic urban & mobility ontology: live JMA Tokyo weather (AMeDAS 44132 via www.jma.go.jp with 2-pin /ipfs fallback), events, k>=15 anonymized human flow, traffic volume links, transit vehicles, PII-redacted CV vehicle hypotheses, vehicle models, MLIT recall refs, UNSPSC v26 parts, 10 NTA-verified corporates, and 9 e-Gov LawIds incl. Road Transport Vehicle Act Art. 63-2 and Vehicle Restriction Order Art. 3 (AWAI-5044).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/sub-earth/seamless-mobility-manifest.mts',
    observedAt: SEAMLESS_MOBILITY_MANIFEST.observedAt,
    entityCount: SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.entityCount + SEAMLESS_MOBILITY_MANIFEST.bridgeTiles.reduce((acc, t) => acc + t.featureCount, 0),
    shardCount: SEAMLESS_MOBILITY_MANIFEST.bridgeTiles.length + 1,
    bytesStored: SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.compressedBytes + SEAMLESS_MOBILITY_MANIFEST.bridgeTiles.reduce((acc, t) => acc + t.compressedBytes, 0),
    license: 'Public Official Metadata / JMA / MLIT / e-Gov Law / NTA Corporate Number / UNSPSC v26 Ref (commercialOk, piiExcluded=true)',
    commercialOk: true,
    objectTypes: [
      { ...ot('tokyo-dynamic-mobility', 'JmaObservation', 'stationId', 'stationNameJa', 'Live Japan Meteorological Agency Tokyo weather observation (:weather/JmaObservation, AMeDAS 44132).'), kotobaType: ':weather/JmaObservation' },
      { ...ot('tokyo-dynamic-mobility', 'PedestrianMeshDensity', 'rid', 'districtJa', '250m anonymized pedestrian flow mesh (:flow/PedestrianMeshDensity, kAnonymityMin=15, individualTrackingForbidden=true).'), kotobaType: ':flow/PedestrianMeshDensity' },
      { ...ot('tokyo-dynamic-mobility', 'UndergroundPassage', 'rid', 'labelJa', 'Weather-adaptive underground pedestrian passage (:geo/UndergroundPassage) such as Yaechika and Marunouchi Central.'), kotobaType: ':geo/UndergroundPassage' },
      { ...ot('tokyo-dynamic-mobility', 'TransitVehicle', 'rid', 'labelJa', 'Public transit vehicle (:mobility/TransitVehicle) with piiPlateRedacted=true and containsPrivatePlatePii=false.'), kotobaType: ':mobility/TransitVehicle' },
      { ...ot('tokyo-dynamic-mobility', 'DetectedVehicleHypothesis', 'rid', 'labelJa', 'PII-redacted CV-detected vehicle hypothesis (:keshiki/DetectedVehicleHypothesis); observedPromotionForbidden=true.'), kotobaType: ':keshiki/DetectedVehicleHypothesis' },
      { ...ot('tokyo-dynamic-mobility', 'VehicleModel', 'modelCode', 'labelJa', 'Japanese transit/commercial vehicle model specification (:vehicle/VehicleModel).'), kotobaType: ':vehicle/VehicleModel' },
      { ...ot('tokyo-dynamic-mobility', 'RecallNotice', 'recallRef', 'labelJa', 'Public MLIT recall system reference (:vehicle/RecallNotice) grounded in Road Transport Vehicle Act Art. 63-2.'), kotobaType: ':vehicle/RecallNotice' },
      { ...ot('tokyo-dynamic-mobility', 'RoadLinkTelemetry', 'rid', 'labelJa', 'Road link traffic volume, speed, heavy-vehicle ratio, and weight limit (:traffic/RoadLinkTelemetry).'), kotobaType: ':traffic/RoadLinkTelemetry' },
      { ...ot('tokyo-dynamic-mobility', 'StatuteArticle', 'lawId', 'labelJa', 'Verified e-Gov statute article (:legal/StatuteArticle) incl. Road Transport Vehicle Act Art. 63-2, Vehicle Restriction Order Art. 3, Fire Service Act Art. 17, Air Pollution Control Act.'), kotobaType: ':legal/StatuteArticle' },
    ],
    linkTypes: [
      { ...lt('mobility-underground-to-station', 'tokyo-dynamic-mobility', 'UndergroundPassage', 'tokyo-station-twin', 'Building', 'subsurface-link', 'observed'), kotobaLinkType: ':geo/subsurface-link' },
      { ...lt('mobility-vehicle-oem-in-corporate', 'tokyo-dynamic-mobility', 'TransitVehicle', 'corporate', 'CorporateEntity', 'manufactured-by', 'schema-bridge'), kotobaLinkType: ':corp/manufactured-by' },
      { ...lt('mobility-statute-in-legal', 'tokyo-dynamic-mobility', 'StatuteArticle', 'legal', 'Statute', 'article-of', 'schema-bridge'), kotobaLinkType: ':legal/article-of' },
      { ...lt('mobility-recall-in-legal', 'tokyo-dynamic-mobility', 'RecallNotice', 'legal', 'Statute', 'statutory-basis', 'schema-bridge'), kotobaLinkType: ':legal/statutory-basis' },
      { ...lt('mobility-weather-in-geospatial', 'tokyo-dynamic-mobility', 'JmaObservation', 'geospatial', 'GeoFeature', 'observes-location', 'observed'), kotobaLinkType: ':weather/observes-location' },
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-indexed',
    queryabilityReason: '4 bridge /ipfs tiles (<25 KiB gz each) served via GET /ontology/v1/sub-earth/tiles-manifest (L0.5, L-0.5, L-1.5, L-2.5; strict L0..L4 -> 0 tiles) plus live JMA edge weather merged via GET /ontology/v1/sub-earth/dynamic-snapshot (300s stateless caches.default TTL, 2-pin /ipfs fallback, externalBrowserHostsRequired=[]) and unified 7-hop traversal via GET /ontology/v1/sub-earth/object/:rid.',
    basisCid: SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot.cid,
    defaultSqlPreset: 'SELECT rid, labelJa, epistemicStatus, vehicleClass FROM TransitVehicle ORDER BY rid LIMIT 20',
  },
  {
    domainId: 'tatemono-bim-fudosan',
    rid: 'ri.ontology.yataverse.domain.tatemono-bim-fudosan',
    displayName: 'Building BIM & 9-Domain Real-Estate Lifecycle (tatemono-bim-fudosan)',
    displayNameJa: '建物 BIM・設備・不動産権利・契約・保険・法令ライフサイクル',
    description: 'Tokyo Station 3-building pilot (Marunouchi Building, JP Tower / KITTE, GranTokyo North Tower) modeled across 9 building lifecycle domains: public-photo parametric BIM (observed PLATEAU envelope vs hypothesis slices with falsifiers), Brick/UNSPSC v26 MEP equipment, AEC supply chain, land price/PML/ownership rights (containsNaturalPersonPii=false), AM/PM/BM & statutory inspections, JSIC tenant anchors linked to k>=15 flow & underground corridors, 3-tier contract visibility (observed-public / hypothesis-public / E2EE metadata slots using kagitaba:// DEK ref, containsRawContractText=false), insurance/hazard/PML with excludesUninspectedEquipment checks, and ESG plus 19 live-verified e-Gov LawIds (AWAI-5108).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/sub-earth/building-bim-lifecycle-manifest.mts',
    observedAt: BUILDING_BIM_LIFECYCLE_MANIFEST.observedAt,
    entityCount: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.entityCount + BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks.reduce((acc, p) => acc + p.entityCount, 0),
    shardCount: 1 + BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks.length,
    bytesStored: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.compressedBytes + BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks.reduce((acc, p) => acc + p.compressedBytes, 0),
    license: 'Public Official Metadata (MLIT PLATEAU / e-Gov Law / NTA JCN / UNSPSC v26 / Brick / IFC 4.3; commercialOk, piiExcluded=true)',
    commercialOk: true,
    objectTypes: [
      { ...ot('tatemono-bim-fudosan', 'BuildingBim', 'buildingId', 'nameJa', 'Public-photo reconstructed parametric BIM envelope and storey slices (:bim/Building).'), kotobaType: ':bim/Building' },
      { ...ot('tatemono-bim-fudosan', 'EquipmentAsset', 'assetId', 'labelJa', 'MEP equipment linked to Brick Schema, UNSPSC v26, NTA manufacturer JCN, and LCC (:setsubi/EquipmentAsset).'), kotobaType: ':setsubi/EquipmentAsset' },
      { ...ot('tatemono-bim-fudosan', 'StatutoryInspection', 'inspectionId', 'labelJa', 'Statutory inspection record under BSA Art. 12, Fire Service Act Art. 17-3-3, Electricity Business Act, Sanitation, Energy, and Fluorocarbon laws (:hozen/StatutoryInspection).'), kotobaType: ':hozen/StatutoryInspection' },
      { ...ot('tatemono-bim-fudosan', 'OwnershipValuation', 'buildingId', 'ownerDisplayLabel', 'Corporate owner rights, public MLIT land price/rosenka benchmarks, and PML bands (:tochi/OwnershipValuation).'), kotobaType: ':tochi/OwnershipValuation' },
      { ...ot('tatemono-bim-fudosan', 'TenantAnchor', 'tenantId', 'nameJa', 'Public corporate/commercial tenant anchor with JSIC sector bridged to k>=15 flow & underground corridors (:tenant/TenantAnchor).'), kotobaType: ':tenant/TenantAnchor' },
      { ...ot('tatemono-bim-fudosan', 'BuildingContract', 'contractId', 'labelJa', '3-tier lease, construction, FM/POG, and DHC/PPA contract taxonomy with metadata-only E2EE slots (:keiyaku/BuildingContract).'), kotobaType: ':keiyaku/BuildingContract' },
      { ...ot('tatemono-bim-fudosan', 'BuildingInsurance', 'policyId', 'labelJa', 'Fire/all-risk, earthquake PML, liability, machinery, CAR/EAR, BI, and cyber BEMS/OT insurance model (:hoken/InsurancePolicy).'), kotobaType: ':hoken/InsurancePolicy' },
      { ...ot('tatemono-bim-fudosan', 'StatuteArticle', 'lawId', 'labelJa', 'Live-verified e-Gov Japanese building lifecycle statute metadata (:legal/StatuteArticle).'), kotobaType: ':legal/StatuteArticle' },
    ],
    linkTypes: [
      { ...lt('bim-linked-to-tokyo-building', 'tatemono-bim-fudosan', 'BuildingBim', 'tokyo-station-twin', 'Building', 'extends-plateau-building', 'observed'), kotobaLinkType: ':bim/extends-plateau-building' },
      { ...lt('bim-linked-to-mobility-flow', 'tatemono-bim-fudosan', 'TenantAnchor', 'tokyo-dynamic-mobility', 'PedestrianMeshDensity', 'served-by-flow-mesh', 'observed'), kotobaLinkType: ':tenant/served-by-flow-mesh' },
      { ...lt('bim-stakeholder-in-corporate', 'tatemono-bim-fudosan', 'BuildingBim', 'corporate', 'CorporateEntity', 'owned-built-or-insured-by', 'schema-bridge'), kotobaLinkType: ':corp/stakeholder' },
      { ...lt('bim-statute-in-legal', 'tatemono-bim-fudosan', 'StatuteArticle', 'legal', 'Statute', 'article-of', 'schema-bridge'), kotobaLinkType: ':legal/article-of' },
      { ...lt('bim-located-in-geospatial', 'tatemono-bim-fudosan', 'BuildingBim', 'geospatial', 'GeoFeature', 'located-in', 'schema-bridge'), kotobaLinkType: ':geo/located-in' },
      { ...lt('bim-aec-value-chain', 'tatemono-bim-fudosan', 'BuildingBim', 'value-chain', 'SupplyChainBenchmark', 'aec-lifecycle-chain', 'schema-bridge'), kotobaLinkType: ':vc/aec-chain' },
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-indexed',
    queryabilityReason: '4 immutable 2-pin /ipfs/<cid> blocks (1 compact L-2 index <4 KiB gz + 3 lazy single-building packs) served via GET /ontology/v1/sub-earth/{buildings-index,building-bim/:buildingId,building-lifecycle/:buildingId} with zero DO migrations, piiExcluded=true, containsNaturalPersonPii=false, containsRawContractText=false, r2Used=false, and b2BackedOnly=true.',
    basisCid: BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.cid,
    defaultSqlPreset: 'SELECT buildingId, nameJa, heightMeters, floorsAboveGround, completionYear FROM BuildingBim ORDER BY buildingId LIMIT 10',
  },
  {
    domainId: 'sekai-tatemono-bim',
    rid: 'ri.ontology.yataverse.domain.sekai-tatemono-bim',
    displayName: 'Worldwide 6-City Building BIM & 195-Country Universal Bridge (sekai-tatemono-bim)',
    displayNameJa: '世界6都市 建物BIM・195か国ユニバーサル空間ブリッジ',
    description: 'Worldwide 6 flagship cities (Tokyo Marunouchi reusing Phase 6A without duplication, New York City, London, Paris La Defense, Singapore Marina Bay, Sydney CBD; 18 total BIM buildings) plus a 195-country UN M49 / ISO 3166-1 universal fallback bridge pinned across 7 immutable /ipfs blocks. Crosswalks ISO 19650, IFC 4.3, Brick Schema, UNSPSC v26, ISO 17442 GLEIF LEI (mod-97 verified), Overture Maps H3, SEC CIK/PLUTO, UK BSA 2022/HM Land Registry, INSEE SIRENE/DVF/EU EPBD, ACRA/URA/BCA Green Mark, ABN/NSW Digital Twin/NABERS, and MLIT PLATEAU with live SSRF-allowlisted weather, strict PII/raw-contract exclusion, and Tier 3 kagitaba:// E2EE metadata slots (AWAI-5133).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'ontology/sub-earth/global-building-twin-manifest.mts',
    observedAt: GLOBAL_BUILDING_TWIN_MANIFEST.observedAt,
    entityCount: GLOBAL_BUILDING_TWIN_MANIFEST.regionsManifestBlock.entityCount + GLOBAL_BUILDING_TWIN_MANIFEST.countriesBridgeBlock.entityCount + GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.reduce((acc, p) => acc + p.entityCount, 0),
    shardCount: 2 + GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.length,
    bytesStored: GLOBAL_BUILDING_TWIN_MANIFEST.regionsManifestBlock.compressedBytes + GLOBAL_BUILDING_TWIN_MANIFEST.countriesBridgeBlock.compressedBytes + GLOBAL_BUILDING_TWIN_MANIFEST.regionPacks.reduce((acc, p) => acc + p.compressedBytes, 0),
    license: 'Public Official Metadata (GLEIF LEI CC0 / Open-Meteo CC BY 4.0 / UN M49 / ISO 19650 / IFC 4.3 / Brick / UNSPSC v26; commercialOk, piiExcluded=true)',
    commercialOk: true,
    objectTypes: [
      { ...ot('sekai-tatemono-bim', 'GlobalBuildingBim', 'buildingId', 'nameEn', 'Global flagship building parametric BIM and 9-domain lifecycle pack (:sekai-bim/GlobalBuilding).'), kotobaType: ':sekai-bim/GlobalBuilding' },
      { ...ot('sekai-tatemono-bim', 'GlobalRegionHub', 'regionId', 'cityNameEn', 'Flagship city hub entry in the global spatial router manifest (:sekai-bim/RegionHub).'), kotobaType: ':sekai-bim/RegionHub' },
      { ...ot('sekai-tatemono-bim', 'GlobalCrosswalk', 'crosswalkId', 'title', 'ISO 19650, IFC 4.3, Brick, UNSPSC v26, GLEIF LEI, and Overture H3 universal crosswalk (:sekai-bim/Iso19650GleifCrosswalk).'), kotobaType: ':sekai-bim/Iso19650GleifCrosswalk' },
      { ...ot('sekai-tatemono-bim', 'CountryBridge', 'iso2', 'nameEn', 'One of 195 UN member/observer states mapped to a regional BIM hub (:sekai-bim/CountryBridge).'), kotobaType: ':sekai-bim/CountryBridge' },
      { ...ot('sekai-tatemono-bim', 'JurisdictionStatuteCrosswalk', 'statuteCrosswalkId', 'title', 'Multi-jurisdiction building safety, carbon, and insurance statute crosswalk (:sekai-bim/StatuteCrosswalk).'), kotobaType: ':sekai-bim/StatuteCrosswalk' },
      { ...ot('sekai-tatemono-bim', 'GlobalCityWeather', 'regionId', 'cityNameEn', 'Live SSRF-allowlisted city weather observation with 2-pin /ipfs fallback (:weather/GlobalCityObservation).'), kotobaType: ':weather/GlobalCityObservation' },
    ],
    linkTypes: [
      { ...lt('global-bim-reuses-tokyo-pilot', 'sekai-tatemono-bim', 'GlobalBuildingBim', 'tatemono-bim-fudosan', 'BuildingBim', 'extends-tokyo-pilot', 'observed'), kotobaLinkType: ':sekai-bim/extends-tokyo-pilot' },
      { ...lt('global-bim-maps-195-countries', 'sekai-tatemono-bim', 'CountryBridge', 'sekai', 'Country', 'maps-to-country', 'schema-bridge'), kotobaLinkType: ':sekai-bim/maps-to-country' },
      { ...lt('global-bim-gleif-lei-corporate', 'sekai-tatemono-bim', 'GlobalBuildingBim', 'corporate', 'CorporateEntity', 'gleif-lei-stakeholder', 'schema-bridge'), kotobaLinkType: ':corp/gleif-lei-stakeholder' },
      { ...lt('global-bim-overture-geospatial', 'sekai-tatemono-bim', 'GlobalRegionHub', 'geospatial', 'GeoFeature', 'located-in', 'schema-bridge'), kotobaLinkType: ':geo/located-in' },
      { ...lt('global-bim-statute-in-legal', 'sekai-tatemono-bim', 'JurisdictionStatuteCrosswalk', 'legal', 'Statute', 'article-of', 'schema-bridge'), kotobaLinkType: ':legal/article-of' },
      { ...lt('global-bim-aec-value-chain', 'sekai-tatemono-bim', 'GlobalBuildingBim', 'value-chain', 'SupplyChainBenchmark', 'aec-lifecycle-chain', 'schema-bridge'), kotobaLinkType: ':vc/aec-chain' },
      { ...lt('global-bim-realtime-hazard', 'sekai-tatemono-bim', 'GlobalRegionHub', 'realtime-telemetry', 'SeismicEvent', 'hazard-telemetry', 'schema-bridge'), kotobaLinkType: ':realtime/hazard-telemetry' },
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-indexed',
    queryabilityReason: '7 immutable 2-pin /ipfs/<cid> blocks (1 compact global-regions-manifest <4 KiB gz, 1 195-country UN M49/ISO 3166 bridge, 5 international city packs; Tokyo reuses Phase 6A) served via GET /ontology/v1/sub-earth/{regions-manifest,region/:regionId/buildings-index,region/:regionId/building-bim/:buildingId,region/:regionId/building-lifecycle/:buildingId,global-weather/:regionId} with zero DO migrations, 0-byte inactive-region spatial routing, r2Used=false, and b2BackedOnly=true.',
    basisCid: GLOBAL_BUILDING_TWIN_MANIFEST.regionsManifestBlock.cid,
    defaultSqlPreset: 'SELECT regionId, cityNameEn, countryIso2, currency, buildingCount FROM GlobalRegionHub ORDER BY regionId LIMIT 10',
  },
  {
    domainId: 'keshiki',
    rid: 'ri.ontology.yataverse.domain.keshiki',
    displayName: 'Keshiki L0 Imagery & Change-Detection Hypotheses (dapp:keshiki)',
    displayNameJa: 'Keshiki 衛星・街路画像 L0 仮説・変化検出',
    description: 'L0-earth-surface satellite optical/SAR and PII-redacted street-view imagery ontology (awai.keshiki.imagery.v1) with lazy PLATEAU L-1..L-3 spatial join bridge descriptors (eagerLoadSubEarth=false, zero L-4 eager loads). Strictly hypothesis/proposal-only (epistemicStatus="hypothesis", observedPromotion="forbidden", verdictProhibited=true, non-empty falsifiers), zero external tile APIs, piiExcluded=true, fullTextBytesHeld=0. Initial B2 CARv2 catalog-head seq 1 publishes the synthetic Tokyo Bay / Haneda contract-check fixture (4 scenes, 7 objects, 2 deltas, 1 reconstruction, 5 links, 6 source audits = 25 rows; dataOrigin="synthetic-contract-check", real-public-probe=0) pending Wave 3C real STAC metadata ingestion (AWAI-5209 / AWAI-5206 / AWAI-329).',
    sourceRepo: 'network-awai/app-itonami-yataverse',
    sourceRef: 'docs/evidence/keshiki-w3b-b2-catalog-20270102/receipt.json',
    observedAt: '2027-01-02T06:40:04.386Z',
    entityCount: 25,
    shardCount: 1,
    bytesStored: 9552,
    license: 'Apache-2.0 (schema & synthetic-contract-check fixture; admitted real sources CC-BY-4.0 / CC-BY-SA-4.0; fullTextBytesHeld=0)',
    commercialOk: true,
    objectTypes: [
      { ...ot('keshiki', 'ImagerySceneObservation', 'sceneId', 'sceneId', 'L0-earth-surface satellite optical/SAR or PII-redacted street-view scene metadata observation (4 synthetic-contract-check rows).'), kotobaType: ':keshiki/ImagerySceneObservation' },
      { ...ot('keshiki', 'DetectedObjectHypothesis', 'objectId', 'objectClass', 'Detector-emitted object hypothesis with mandatory non-empty falsifiers and observedPromotion="forbidden" (7 rows).'), kotobaType: ':keshiki/DetectedObjectHypothesis' },
      { ...ot('keshiki', 'ChangeDetectionDelta', 'deltaId', 'changeKind', 'Bi-temporal imagery change hypothesis preserving null unmeasured spectral deltas (2 rows).'), kotobaType: ':keshiki/ChangeDetectionDelta' },
      { ...ot('keshiki', 'SurfaceReconstructionArtifact', 'artifactId', 'sceneGroupId', 'Metadata-only 3DGS/COLMAP/DEM reconstruction artifact descriptor (1 row).'), kotobaType: ':keshiki/SurfaceReconstructionArtifact' },
      { ...ot('keshiki', 'ImageryToEntityLink', 'linkId', 'targetEntityId', 'Hypothesis-only cross-domain link binding detected imagery objects to geospatial, corporate, or industrial identifiers (5 rows).'), kotobaType: ':keshiki/ImageryToEntityLink' },
      { ...ot('keshiki', 'KeshikiSourceAuditEntry', 'auditId', 'sourceId', 'Source license, API-key, HTTPS SSRF, and PII gate audit entry (6 rows).'), kotobaType: ':keshiki/KeshikiSourceAuditEntry' },
    ],
    linkTypes: [
      lt('keshiki-scene-detected-objects', 'keshiki', 'ImagerySceneObservation', 'keshiki', 'DetectedObjectHypothesis', 'detected-objects', 'hypothesis'),
      lt('keshiki-before-scene-deltas', 'keshiki', 'ImagerySceneObservation', 'keshiki', 'ChangeDetectionDelta', 'outgoing-change-deltas', 'hypothesis'),
      lt('keshiki-after-scene-deltas', 'keshiki', 'ImagerySceneObservation', 'keshiki', 'ChangeDetectionDelta', 'incoming-change-deltas', 'hypothesis'),
      lt('keshiki-object-entity-links', 'keshiki', 'DetectedObjectHypothesis', 'keshiki', 'ImageryToEntityLink', 'entity-links', 'hypothesis'),
      lt('keshiki-link-geospatial', 'keshiki', 'ImageryToEntityLink', 'geospatial', 'GeoFeature', 'spatial-coincidence', 'schema-bridge'),
      lt('keshiki-link-corporate', 'keshiki', 'ImageryToEntityLink', 'corporate', 'CorporateEntity', 'spatial-coincidence', 'schema-bridge'),
      lt('keshiki-plateau-tokyo-bridge', 'keshiki', 'ImagerySceneObservation', 'tokyo-station-twin', 'Building', 'lazy-plateau-corridor-link', 'schema-bridge'),
    ],
    storagePlane: 'b2-public-sharded',
    queryability: 'live-snapshot',
    queryabilityReason: 'Published to owned Backblaze B2 (r2Used=false, durableObjectsUsed=false, piiExcluded=true, fullTextBytesHeld=0) as yataverse.ontology.catalog-head/v1 seq 1 (headCid bafyreie7djlik3bl5cyebzrc7df7zog6kbnv4beivzdyghfqj6kfeiw47a, carPackCid bafkreiapeesqzda63gmq76q2isstjvhruyof5il7xikuuzfd62ufv326va, manifestCid bafyreihpc2dbzgzoqachmw3scgwhfnh2ply2nvtipvupunzg5utwogk2e4, overlayCid bafkreihvdjygoyq3n5uicgat5bcjx2bahxhwlrnpcplxgweau67gc7qmb4) with all 4 signed Ed25519 storage receipts and live HTTP 200 SHA-256 readbacks verified via yataverse-read-source=store. Fixture scenes are explicitly tagged synthetic-contract-check (real-public-probe=0); interactive L0 _GlobeView overlay wired into EarthMapView.tsx with lazy LOD.',
    basisCid: 'bafyreie7djlik3bl5cyebzrc7df7zog6kbnv4beivzdyghfqj6kfeiw47a',
    defaultSqlPreset: "SELECT objectId, sceneId, objectClass, confidence, epistemicStatus, observedPromotion, falsifierCount FROM DetectedObjectHypothesis WHERE scaleLevel = 'L0-earth-surface' ORDER BY objectId LIMIT 20",
  },
] as const);

export const CROSS_DOMAIN_BRIDGES: readonly CrossDomainBridge[] = Object.freeze([
  { apiName: 'substance-manufactured-by', fromDomain: 'medical', fromType: 'Substance', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'manufactured-by', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/catalog/domain-catalog.mts' },
  { apiName: 'entity-headquartered-in', fromDomain: 'corporate', fromType: 'CorporateEntity', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'headquartered-in', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/catalog/domain-catalog.mts' },
  { apiName: 'entity-bids-tender', fromDomain: 'corporate', fromType: 'CorporateEntity', toDomain: 'government', toType: 'Tender', relationKind: 'bids-for', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/catalog/domain-catalog.mts' },
  { apiName: 'entity-governed-by-statute', fromDomain: 'corporate', fromType: 'CorporateEntity', toDomain: 'legal', toType: 'Statute', relationKind: 'governed-by', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/catalog/domain-catalog.mts' },
  { apiName: 'entity-sanction-match', fromDomain: 'corporate', fromType: 'CorporateEntity', toDomain: 'crypto-sanctions', toType: 'SanctionEntry', relationKind: 'sanction-match', evidenceStatus: 'hypothesis', sourceRef: 'docs/evidence/inverted-index-partitioned-bench-20261221/README.md' },
  { apiName: 'index-key-matches-corporate', fromDomain: 'partitioned-index', fromType: 'IndexKey', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge', sourceRef: 'docs/evidence/inverted-index-partitioned-bench-20261221/README.md' },
  { apiName: 'msc-classifies-subject', fromDomain: 'mathematics', fromType: 'Msc2020Code', toDomain: 'position-map', toType: 'PositioningSubject', relationKind: 'classifies', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/catalog/domain-catalog.mts' },
  { apiName: 'tender-won-by-entity', fromDomain: 'government', fromType: 'Tender', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'won-by', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/catalog/domain-catalog.mts' },
  { apiName: 'wikidata-entity-matches-corporate', fromDomain: 'wikipedia-hyakka', fromType: 'WikidataEntity', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge', sourceRef: 'docs/evidence/hyakka-chishiki-coverage-20261221/baseline-coverage.json' },
  { apiName: 'wikidata-entity-matches-medical', fromDomain: 'wikipedia-hyakka', fromType: 'WikidataEntity', toDomain: 'medical', toType: 'MedicalConcept', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge', sourceRef: 'docs/evidence/hyakka-chishiki-coverage-20261221/baseline-coverage.json' },
  { apiName: 'wikidata-entity-matches-geospatial', fromDomain: 'wikipedia-hyakka', fromType: 'WikidataEntity', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge', sourceRef: 'docs/evidence/hyakka-chishiki-coverage-20261221/baseline-coverage.json' },
  { apiName: 'realtime-near-hub', fromDomain: 'realtime-telemetry', fromType: 'SeismicEvent', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'near-hub', evidenceStatus: 'observed', sourceRef: 'ontology/realtime/realtime-telemetry-ontology.mts' },
  { apiName: 'realtime-earth-near-hub', fromDomain: 'realtime-telemetry', fromType: 'EarthEvent', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'near-hub', evidenceStatus: 'observed', sourceRef: 'ontology/realtime/realtime-telemetry-ontology.mts' },
  { apiName: 'realtime-orbits-over', fromDomain: 'realtime-telemetry', fromType: 'OrbitalStation', toDomain: 'aviation', toType: 'Airport', relationKind: 'orbits-over', evidenceStatus: 'observed', sourceRef: 'ontology/realtime/realtime-telemetry-ontology.mts' },
  { apiName: 'realtime-near-corporate-hub', fromDomain: 'realtime-telemetry', fromType: 'SeismicEvent', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'near-corporate-hub', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/realtime/realtime-telemetry-ontology.mts' },
  { apiName: 'jinbutsu-crosswalks-shisouka', fromDomain: 'jinbutsu-chishiki', fromType: 'Jinbutsu', toDomain: 'intellectual-lineage', toType: 'Shisouka', relationKind: 'crosswalks-to', evidenceStatus: 'observed', sourceRef: 'ontology/kotoba-domains/jinbutsu-chishiki.readback.json' },
  { apiName: 'factoid-crosswalks-shisouka', fromDomain: 'jinbutsu-chishiki', fromType: 'EikyoFactoid', toDomain: 'intellectual-lineage', toType: 'Shisouka', relationKind: 'crosswalks-to', evidenceStatus: 'observed', sourceRef: 'ontology/kotoba-domains/jinbutsu-chishiki.readback.json' },
  { apiName: 'tokyo-bldg-in-geospatial', fromDomain: 'tokyo-station-twin', fromType: 'Building', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'located-in', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/tokyo-station-ontology.mts' },
  { apiName: 'tokyo-bldg-operated-by-corp', fromDomain: 'tokyo-station-twin', fromType: 'Building', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'operated-by', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/tokyo-station-ontology.mts' },
  { apiName: 'tokyo-tender-in-gyosei', fromDomain: 'tokyo-station-twin', fromType: 'Tender', toDomain: 'government', toType: 'Tender', relationKind: 'classified-in', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/tokyo-station-ontology.mts' },
  { apiName: 'tokyo-statute-in-legal', fromDomain: 'tokyo-station-twin', fromType: 'StatuteArticle', toDomain: 'legal', toType: 'Statute', relationKind: 'article-of', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/tokyo-station-ontology.mts' },
  { apiName: 'tokyo-commodity-cites-tokkyo', fromDomain: 'tokyo-station-twin', fromType: 'CommodityUnspsc', toDomain: 'tokkyo', toType: 'TokkyoShutsugan', relationKind: 'related-patent', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/tokyo-station-ontology.mts' },
  { apiName: 'keiji-kanren-horei-in-legal', fromDomain: 'keiji-tetsuzuki', fromType: 'KanrenHorei', toDomain: 'legal', toType: 'Statute', relationKind: 'references-statute', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/kotoba-domains/keiji-tetsuzuki.readback.json' },
  { apiName: 'kokusai-kuni-in-sekai', fromDomain: 'kokusai-cyber-sousa', fromType: 'KuniCoverage', toDomain: 'sekai', toType: 'Country', relationKind: 'maps-to-country', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/kotoba-domains/kokusai-cyber-sousa.readback.json' },
  { apiName: 'kokusai-mla-relates-keiji', fromDomain: 'kokusai-cyber-sousa', fromType: 'KyojoChuoTokyoku', toDomain: 'keiji-tetsuzuki', toType: 'KokusaiKeiro', relationKind: 'relates-to-mla-route', evidenceStatus: 'observed', sourceRef: 'ontology/kotoba-domains/kokusai-cyber-sousa.readback.json' },
  { apiName: 'keishicho-relates-keiji-tetsuzuki', fromDomain: 'keishicho-sosa-twin', fromType: 'JikenBunya', toDomain: 'keiji-tetsuzuki', toType: 'Moushide', relationKind: 'maps-to-procedure', evidenceStatus: 'observed', sourceRef: 'ontology/kotoba-domains/keishicho-sosa-twin.readback.json' },
  { apiName: 'keishicho-relates-kokusai-cyber', fromDomain: 'keishicho-sosa-twin', fromType: 'SoshikiBusho', toDomain: 'kokusai-cyber-sousa', toType: 'SousaKikan', relationKind: 'crosswalks-to-agency', evidenceStatus: 'observed', sourceRef: 'ontology/kotoba-domains/keishicho-sosa-twin.readback.json' },
  { apiName: 'shiteki-local-join-keishicho', fromDomain: 'shiteki-jinmyaku-e2ee', fromType: 'PrivateAffiliationLink', toDomain: 'keishicho-sosa-twin', toType: 'Keisatsusho', relationKind: 'local-join-anchor', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/kotoba-domains/shiteki-jinmyaku-e2ee.readback.json' },
  { apiName: 'shiteki-local-join-kokusai', fromDomain: 'shiteki-jinmyaku-e2ee', fromType: 'PrivateAffiliationLink', toDomain: 'kokusai-cyber-sousa', toType: 'SousaKikan', relationKind: 'local-join-anchor', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/kotoba-domains/shiteki-jinmyaku-e2ee.readback.json' },
  { apiName: 'shiteki-local-join-keiji', fromDomain: 'shiteki-jinmyaku-e2ee', fromType: 'PrivateAffiliationLink', toDomain: 'keiji-tetsuzuki', toType: 'Kikan', relationKind: 'local-join-anchor', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/kotoba-domains/shiteki-jinmyaku-e2ee.readback.json' },
  { apiName: 'mobility-underground-to-station', fromDomain: 'tokyo-dynamic-mobility', fromType: 'UndergroundPassage', toDomain: 'tokyo-station-twin', toType: 'Building', relationKind: 'subsurface-link', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/seamless-mobility-ontology.mts' },
  { apiName: 'mobility-vehicle-oem-in-corporate', fromDomain: 'tokyo-dynamic-mobility', fromType: 'TransitVehicle', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'manufactured-by', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/seamless-mobility-ontology.mts' },
  { apiName: 'mobility-statute-in-legal', fromDomain: 'tokyo-dynamic-mobility', fromType: 'StatuteArticle', toDomain: 'legal', toType: 'Statute', relationKind: 'article-of', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/seamless-mobility-ontology.mts' },
  { apiName: 'mobility-recall-in-legal', fromDomain: 'tokyo-dynamic-mobility', fromType: 'RecallNotice', toDomain: 'legal', toType: 'Statute', relationKind: 'statutory-basis', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/seamless-mobility-ontology.mts' },
  { apiName: 'mobility-weather-in-geospatial', fromDomain: 'tokyo-dynamic-mobility', fromType: 'JmaObservation', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'observes-location', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/seamless-mobility-ontology.mts' },
  { apiName: 'bim-linked-to-tokyo-building', fromDomain: 'tatemono-bim-fudosan', fromType: 'BuildingBim', toDomain: 'tokyo-station-twin', toType: 'Building', relationKind: 'extends-plateau-building', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts' },
  { apiName: 'bim-linked-to-mobility-flow', fromDomain: 'tatemono-bim-fudosan', fromType: 'TenantAnchor', toDomain: 'tokyo-dynamic-mobility', toType: 'PedestrianMeshDensity', relationKind: 'served-by-flow-mesh', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts' },
  { apiName: 'bim-stakeholder-in-corporate', fromDomain: 'tatemono-bim-fudosan', fromType: 'BuildingBim', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'owned-built-or-insured-by', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts' },
  { apiName: 'bim-statute-in-legal', fromDomain: 'tatemono-bim-fudosan', fromType: 'StatuteArticle', toDomain: 'legal', toType: 'Statute', relationKind: 'article-of', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts' },
  { apiName: 'bim-located-in-geospatial', fromDomain: 'tatemono-bim-fudosan', fromType: 'BuildingBim', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'located-in', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts' },
  { apiName: 'bim-aec-value-chain', fromDomain: 'tatemono-bim-fudosan', fromType: 'BuildingBim', toDomain: 'value-chain', toType: 'SupplyChainBenchmark', relationKind: 'aec-lifecycle-chain', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/building-bim-lifecycle-ontology.mts' },
  { apiName: 'global-bim-reuses-tokyo-pilot', fromDomain: 'sekai-tatemono-bim', fromType: 'GlobalBuildingBim', toDomain: 'tatemono-bim-fudosan', toType: 'BuildingBim', relationKind: 'extends-tokyo-pilot', evidenceStatus: 'observed', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'global-bim-maps-195-countries', fromDomain: 'sekai-tatemono-bim', fromType: 'CountryBridge', toDomain: 'sekai', toType: 'Country', relationKind: 'maps-to-country', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'global-bim-gleif-lei-corporate', fromDomain: 'sekai-tatemono-bim', fromType: 'GlobalBuildingBim', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'gleif-lei-stakeholder', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'global-bim-overture-geospatial', fromDomain: 'sekai-tatemono-bim', fromType: 'GlobalRegionHub', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'located-in', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'global-bim-statute-in-legal', fromDomain: 'sekai-tatemono-bim', fromType: 'JurisdictionStatuteCrosswalk', toDomain: 'legal', toType: 'Statute', relationKind: 'article-of', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'global-bim-aec-value-chain', fromDomain: 'sekai-tatemono-bim', fromType: 'GlobalBuildingBim', toDomain: 'value-chain', toType: 'SupplyChainBenchmark', relationKind: 'aec-lifecycle-chain', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'global-bim-realtime-hazard', fromDomain: 'sekai-tatemono-bim', fromType: 'GlobalRegionHub', toDomain: 'realtime-telemetry', toType: 'SeismicEvent', relationKind: 'hazard-telemetry', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/sub-earth/global-building-twin-ontology.mts' },
  { apiName: 'keshiki-link-geospatial', fromDomain: 'keshiki', fromType: 'ImageryToEntityLink', toDomain: 'geospatial', toType: 'GeoFeature', relationKind: 'spatial-coincidence', evidenceStatus: 'schema-bridge', sourceRef: 'docs/evidence/keshiki-w3b-b2-catalog-20270102/receipt.json' },
  { apiName: 'keshiki-link-corporate', fromDomain: 'keshiki', fromType: 'ImageryToEntityLink', toDomain: 'corporate', toType: 'CorporateEntity', relationKind: 'spatial-coincidence', evidenceStatus: 'schema-bridge', sourceRef: 'docs/evidence/keshiki-w3b-b2-catalog-20270102/receipt.json' },
  { apiName: 'keshiki-plateau-tokyo-bridge', fromDomain: 'keshiki', fromType: 'ImagerySceneObservation', toDomain: 'tokyo-station-twin', toType: 'Building', relationKind: 'lazy-plateau-corridor-link', evidenceStatus: 'schema-bridge', sourceRef: 'ontology/geo-domains/keshiki-l0-globe-projection.mts' },
] as const);

const DOMAIN_SLUG_RE = /^[a-z][a-z0-9-]{0,63}$/;
// Fail-closed markers for private/encrypted packs. Matched against
// identifiers, license and sourceRef only. Descriptions legitimately
// discuss private-key exclusion for the crypto-sanctions domain, so the
// description itself is checked for pack-specific markers, not the word
// private in prose.
const PRIVATE_MARKER_RE = /collection-1|credential|secret|leak/i;
const PRIVATE_PACK_RE = /collection-1|private-pack|encrypted-pack/i;
const CID_RE = /^(bafy|bafk|bafz|Qm)[a-zA-Z0-9]{7,}$/;

export function isValidDomainSlug(value: unknown): boolean {
  return typeof value === 'string' && DOMAIN_SLUG_RE.test(value);
}

export function getDomainEntry(domainId: string): DomainCatalogEntry | undefined {
  return DOMAIN_CATALOG.find((entry) => entry.domainId === domainId);
}

export function validateDomainCatalog(entries: readonly DomainCatalogEntry[]): DomainCatalogEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('domain catalog must be a non-empty array');
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!isValidDomainSlug(entry.domainId)) throw new Error('invalid domainId: ' + String(entry.domainId));
    if (seen.has(entry.domainId)) throw new Error('duplicate domainId: ' + entry.domainId);
    seen.add(entry.domainId);
    const expectedRid = 'ri.ontology.yataverse.domain.' + entry.domainId;
    if (entry.rid !== expectedRid) throw new Error(entry.domainId + ' rid must be ' + expectedRid);
    if (entry.rid !== entry.rid.toLowerCase() || CID_RE.test(entry.rid)) throw new Error(entry.domainId + ' rid/basisCid 5-identity separation violated');
    if (entry.basisCid !== null && !CID_RE.test(entry.basisCid)) throw new Error(entry.domainId + ' basisCid must be a CID or null');
    if (entry.basisCid !== null && entry.basisCid === entry.rid) throw new Error(entry.domainId + ' basisCid must differ from rid');
    if (entry.commercialOk !== true) throw new Error(entry.domainId + ' commercialOk must be true for public catalog entries');
    if (!entry.license || PRIVATE_MARKER_RE.test(entry.license)) throw new Error(entry.domainId + ' license must name the public license basis');
    if (!entry.sourceRef || PRIVATE_MARKER_RE.test(entry.sourceRef)) throw new Error(entry.domainId + ' sourceRef missing or private-marked');
    if (PRIVATE_MARKER_RE.test(entry.domainId) || PRIVATE_PACK_RE.test(entry.description) || PRIVATE_PACK_RE.test(entry.domainId)) throw new Error(entry.domainId + ' private/encrypted marker rejected');
    for (const field of ['entityCount', 'shardCount', 'bytesStored'] as const) {
      const value = entry[field];
      if (value !== null && (!Number.isInteger(value) || value < 0)) throw new Error(entry.domainId + ' ' + field + ' must be a non-negative integer or null');
    }
    if (!QUERYABILITIES.includes(entry.queryability)) throw new Error(entry.domainId + ' invalid queryability');
    if (!STORAGE_PLANES.includes(entry.storagePlane)) throw new Error(entry.domainId + ' invalid storagePlane');
    if (!entry.queryabilityReason) throw new Error(entry.domainId + ' queryabilityReason required');
    if (!entry.defaultSqlPreset.startsWith('SELECT ') || /insert|update|delete|drop|replace/i.test(entry.defaultSqlPreset)) throw new Error(entry.domainId + ' defaultSqlPreset must be read-only SELECT');
    if (!entry.objectTypes || entry.objectTypes.length === 0) throw new Error(entry.domainId + ' objectTypes required');
    for (const t of entry.objectTypes) {
      if (!t.apiName || !t.rid.startsWith('ri.ontology.yataverse.')) throw new Error(entry.domainId + ' objectType rid invalid');
      if (CID_RE.test(t.rid)) throw new Error(entry.domainId + ' objectType rid must not be a CID');
    }
  }
  return [...entries];
}

validateDomainCatalog(DOMAIN_CATALOG);

export function domainCatalogSummary(): { domainCount: number; knownEntityCount: number | null; knownShardCount: number | null; queryableNowDomains: string[]; metadataOnlyDomains: string[] } {
  let known = 0;
  let entitiesKnown = false;
  let shardsKnown = false;
  let shardTotal = 0;
  const queryable: string[] = [];
  const meta: string[] = [];
  for (const e of DOMAIN_CATALOG) {
    if (e.entityCount !== null) { known += e.entityCount; entitiesKnown = true; }
    if (e.shardCount !== null) { shardTotal += e.shardCount; shardsKnown = true; }
    if (e.queryability === 'metadata-only') meta.push(e.domainId); else queryable.push(e.domainId);
  }
  return {
    domainCount: DOMAIN_CATALOG.length,
    knownEntityCount: entitiesKnown ? known : null,
    knownShardCount: shardsKnown ? shardTotal : null,
    queryableNowDomains: queryable,
    metadataOnlyDomains: meta,
  };
}

const WIKI_DECISION_OPTIONS = [
  { id: 'a-unified-public-catalog-and-object-wiki', title: 'Verified public catalog plus searchAround/partitioned-index Object Wiki with strict private-pack exclusion', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
  { id: 'b-separate-per-bot-uis-only', title: 'Keep medical/geo/corporate/legal silos separate with no cross-domain links', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
  { id: 'c-sql-table-viewer-only', title: 'SQL table viewer only, no Wikipedia-style bidirectional object/link traversal', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
] as const;

function wikiScore(optionId: string, criterionId: string, score: number, evidence: string) {
  return { optionId, criterionId, score, evidence: [evidence] };
}

const WIKI_DECISION_SCORES = [
  wikiScore('a-unified-public-catalog-and-object-wiki', 'verified-goal-throughput', 9, 'one catalog route plus wiki object resolution makes every verified domain queryable/navigation-linked in a single deploy'),
  wikiScore('a-unified-public-catalog-and-object-wiki', 'reversibility', 9, 'isolated new modules and one route hook; rollback is the previous Worker version'),
  wikiScore('a-unified-public-catalog-and-object-wiki', 'canonical-source-alignment', 10, 'single canonical .mts catalog (domain-catalog.mts) with generated worker/ui projections'),
  wikiScore('a-unified-public-catalog-and-object-wiki', 'impact-containment', 8, 'owned repo only, read-only public routes, privatePacksExcluded=true'),
  wikiScore('a-unified-public-catalog-and-object-wiki', 'operational-simplicity', 7, 'reuses Worker CSP/bundle patterns, no new service or migration'),
  wikiScore('a-unified-public-catalog-and-object-wiki', 'cost-performance', 10, 'no paid service; static catalog plus existing B2/index reads'),
  wikiScore('b-separate-per-bot-uis-only', 'verified-goal-throughput', 4, 'silos stay undiscoverable; cross-domain traversal remains impossible'),
  wikiScore('b-separate-per-bot-uis-only', 'reversibility', 7, 'no shared surface to roll back, but each silo needs separate rework'),
  wikiScore('b-separate-per-bot-uis-only', 'canonical-source-alignment', 4, 'each bot UI would fork its own domain definitions'),
  wikiScore('b-separate-per-bot-uis-only', 'impact-containment', 6, 'contained per silo but multiplies surfaces'),
  wikiScore('b-separate-per-bot-uis-only', 'operational-simplicity', 3, 'N separate UIs and link conventions to operate'),
  wikiScore('b-separate-per-bot-uis-only', 'cost-performance', 9, 'no new shared runtime, only duplicated per-silo work'),
  wikiScore('c-sql-table-viewer-only', 'verified-goal-throughput', 5, 'rows queryable but objects/links/backlinks undiscoverable for humans'),
  wikiScore('c-sql-table-viewer-only', 'reversibility', 8, 'viewer change only, easy to revert'),
  wikiScore('c-sql-table-viewer-only', 'canonical-source-alignment', 6, 'reuses SQL surface but no canonical object/link identity layer'),
  wikiScore('c-sql-table-viewer-only', 'impact-containment', 7, 'existing viewer scope only'),
  wikiScore('c-sql-table-viewer-only', 'operational-simplicity', 6, 'one viewer, but no link traversal to operate'),
  wikiScore('c-sql-table-viewer-only', 'cost-performance', 10, 'no paid service'),
];

export const WIKI_DESIGN_DECISION_ID = 'yataverse.wiki.cross-domain-catalog-explorer' as const;

export const wikiDesignDecision: PositionMapDesignDecision = (() => {
  const draft: PositionMapDesignDecision = {
    decisionId: WIKI_DESIGN_DECISION_ID,
    question: 'Should Yataverse expose one unified public domain catalog with a Wikipedia-style cross-domain object/link wiki (AWAI-4650)?',
    scope: DOMAIN_CATALOG_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria: canonicalDesignCriteria(),
    options: WIKI_DECISION_OPTIONS.map((o) => ({ id: o.id, title: o.title, gate: o.gate })),
    scores: WIKI_DECISION_SCORES,
    totals: [],
    ranking: [],
    chosenOptionId: '',
    gateClass: 'a',
    gateRoute: 'inside-existing-authority',
    requiresOwner: false,
    outcome: 'agent-executes',
    hold: false,
    secretsLogged: false,
    mutatesPort8788: false,
    observedAt: DOMAIN_CATALOG_OBSERVED_AT,
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, { decisionId: WIKI_DESIGN_DECISION_ID, scope: DOMAIN_CATALOG_SCOPE });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? '',
    gateClass: computed.gateClass,
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
})();

export const WIKI_POLICY_REF = POSITION_MAP_CRITERIA_POLICY;
