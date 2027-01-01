// Unified Wikipedia-style Object/Link Wiki resolver (codex:AWAI-4650).
// Pure and deterministic. Seeded objects come from real in-repo data
// (canonicalPositionMap subjects, VALUE_CHAIN_DATA benchmarks, MSC2020
// seeded codes). Every other objectType resolves as an honest schema page
// so metadata-only domains navigate cleanly instead of 404ing or
// fabricating rows.
import { canonicalPositionMap } from '../position-map/position-map.mts';
import { VALUE_CHAIN_DATA, VALUE_CHAIN_SCHEMA } from '../value-chain/value-chain-sql.mts';
import { DOMAIN_CATALOG, CROSS_DOMAIN_BRIDGES, getDomainEntry, isValidDomainSlug } from '../catalog/domain-catalog.mts';
import type { DomainCatalogEntry } from '../catalog/domain-catalog.mts';
import { SEEDED_APP_STORE_SYNC_SNAPSHOT } from '../app-store-sync/latest-snapshot.generated.mts';
import { REALTIME_WIKI_FEATURED_ANCHORS } from '../realtime/realtime-telemetry-ontology.mts';
import {
  TOKYO_STATION_WIKI_ANCHOR_LINKS,
  TOKYO_STATION_WIKI_FEATURED_ANCHORS,
} from '../sub-earth/tokyo-station-ontology.mts';
import {
  SEAMLESS_MOBILITY_WIKI_ANCHOR_LINKS,
  SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS,
} from '../sub-earth/seamless-mobility-ontology.mts';
import {
  BUILDING_BIM_WIKI_ANCHOR_LINKS,
  BUILDING_BIM_WIKI_FEATURED_ANCHORS,
} from '../sub-earth/building-bim-lifecycle-ontology.mts';
import {
  GLOBAL_BUILDING_WIKI_ANCHOR_LINKS,
  GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS,
} from '../sub-earth/global-building-twin-ontology.mts';

export const OBJECT_WIKI_SCHEMA = 'yataverse.ontology.object-wiki/v1' as const;
export const WIKI_SEARCH_MAX_QUERY_CHARS = 120;
export const WIKI_SEARCH_MAX_LIMIT = 50;

export type WikiLink = {
  linkType: string;
  relationKind: string;
  targetDomain: string;
  targetType: string;
  targetPk: string;
  targetTitle: string;
  targetHref: string;
  crossDomain: boolean;
  evidenceStatus: 'observed' | 'hypothesis' | 'schema-bridge';
};

export type WikiCardGuards = {
  proposalOnly: true;
  grantsAuthority: false;
  dataEqualsAuthority: false;
  piiExcluded: true;
  fullTextBytesHeld: 0;
};

export type WikiCardSectionItem = {
  label: string;
  detail: string;
  meta?: string;
  href?: string;
  sourceUrl?: string;
};

export type WikiCardSection = {
  id: string;
  heading: string;
  items: WikiCardSectionItem[];
};

export type WikiObjectCard = {
  schema: typeof OBJECT_WIKI_SCHEMA;
  rid: string;
  domainId: string;
  objectType: string;
  primaryKey: string;
  title: string;
  summary: string;
  status: 'observed' | 'schema-bridge' | 'hypothesis';
  properties: { name: string; value: string }[];
  provenance: { basisCid: string | null; sourceRepo: string; sourceRef: string; license: string; observedAt: string; executionPlane: string };
  outboundLinks: WikiLink[];
  inboundLinks: WikiLink[];
  searchAroundLinks: { linkType: string; href: string }[];
  sqlQuery: string;
  orbitHref: string;
  queryability: DomainCatalogEntry['queryability'];
  queryabilityReason: string;
  guards?: WikiCardGuards;
  sections?: WikiCardSection[];
};

export type WikiSearchHit = {
  domainId: string;
  objectType: string;
  primaryKey: string;
  title: string;
  kind: 'object' | 'schema' | 'domain';
  href: string;
};

export type WikiResolveError = { ok: false; status: 400 | 404; error: string; detail: string };
export type WikiResolveResult = { ok: true; card: WikiObjectCard } | WikiResolveError;

export function wikiHref(domain: string, objectType: string, pk: string): string {
  return '/objects/' + encodeURIComponent(domain) + '/' + encodeURIComponent(objectType) + '/' + encodeURIComponent(pk);
}

export function objectRid(domain: string, objectType: string, pk: string): string {
  const slug = pk.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'root';
  return 'ri.ontology.yataverse.wiki-' + domain + '.' + objectType.toLowerCase() + '-' + slug;
}

type SeededObject = {
  domainId: string;
  objectType: string;
  primaryKey: string;
  title: string;
  summary: string;
  status: WikiObjectCard['status'];
  properties: { name: string; value: string }[];
};

const SEEDED_OBJECTS: SeededObject[] = [
  ...canonicalPositionMap.subjects.map((s): SeededObject => ({
    domainId: 'position-map',
    objectType: 'PositioningSubject',
    primaryKey: s.id,
    title: s.label,
    summary: s.summary ?? s.label,
    status: 'observed',
    properties: [
      { name: 'subjectId', value: s.id },
      { name: 'kind', value: s.kind },
      { name: 'rid', value: s.rid },
    ],
  })),
  ...VALUE_CHAIN_DATA.map((d): SeededObject => ({
    domainId: 'value-chain',
    objectType: 'SupplyChainBenchmark',
    primaryKey: d.chainId,
    title: d.chainLabel,
    summary: 'Value-chain benchmark for ' + d.chainLabel + ' (creator ' + d.creatorUsd + '%, participant capture ' + Math.round((d.creatorUsd + d.cocreatorUsd) * 10) / 10 + '%).',
    status: 'observed',
    properties: [
      { name: 'chainId', value: d.chainId },
      { name: 'provenanceKind', value: d.provenanceKind },
      { name: 'provenanceRef', value: d.provenanceRef },
      { name: 'participantCapturePct', value: String(Math.round((d.creatorUsd + d.cocreatorUsd) * 10) / 10) },
      { name: 'schema', value: VALUE_CHAIN_SCHEMA },
    ],
  })),
  {
    domainId: 'mathematics',
    objectType: 'Msc2020Code',
    primaryKey: '00A05',
    title: 'Mathematics in general (00A05)',
    summary: 'MSC2020 code 00A05, Mathematics in general, from the seeded mathematics coverage snapshot.',
    status: 'observed',
    properties: [
      { name: 'mscCode', value: '00A05' },
      { name: 'displayName', value: 'Mathematics in general' },
    ],
  },
  {
    domainId: 'value-chain',
    objectType: 'ValueChainNode',
    primaryKey: 'awai-app:creator',
    title: 'Awai app (x402 one-link) creator',
    summary: 'Creator node of the Awai app value chain, derived from VALUE_CHAIN_DATA in-repo.',
    status: 'observed',
    properties: [
      { name: 'nodeId', value: 'awai-app:creator' },
      { name: 'chainId', value: 'awai-app' },
    ],
  },
  {
    domainId: 'app-store-sync',
    objectType: 'AppSyncDrift',
    primaryKey: 'current',
    title: `App Store Sync Drift (${SEEDED_APP_STORE_SYNC_SNAPSHOT.syncStatus})`,
    summary: `Live store.itonami.app rev ${SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.live_site_rev ?? 'unmeasured'} vs awai-os rev ${SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.repo_catalog_rev ?? 'unmeasured'} (${SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.exact_match_count} exact-match, ${SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.classification_only_count} classification-only, ${SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.handover_pair_count} handover-pair).`,
    status: 'observed',
    properties: [
      { name: 'drift_id', value: 'current' },
      { name: 'sync_status', value: SEEDED_APP_STORE_SYNC_SNAPSHOT.syncStatus },
      { name: 'live_site_rev', value: String(SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.live_site_rev ?? 'unmeasured') },
      { name: 'repo_catalog_rev', value: String(SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.repo_catalog_rev ?? 'unmeasured') },
      { name: 'live_site_expired', value: String(SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.live_site_expired ?? 'unmeasured') },
      { name: 'repo_pointer_expired', value: String(SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.repo_pointer_expired ?? 'unmeasured') },
      { name: 'days_until_expiry', value: String(SEEDED_APP_STORE_SYNC_SNAPSHOT.driftView.days_until_expiry ?? 'unmeasured') },
    ],
  },
  ...SEEDED_APP_STORE_SYNC_SNAPSHOT.storeCatalogApps
    .filter((a) => ['network.itonami.shirohan', 'network.itonami.hiring', 'network.itonami.yotei', 'network.awai.drive'].includes(a.package_id))
    .map((a): SeededObject => ({
      domainId: 'app-store-sync',
      objectType: 'StoreCatalogApp',
      primaryKey: a.package_id,
      title: `${a.display_name} (${a.package_id})`,
      summary: `Store catalog app ${a.package_id} at repo rev ${a.repo_catalog_rev ?? 'unmeasured'} / live rev ${a.live_site_rev ?? 'absent'}${a.handover_target_id ? ` (hands over to ${a.handover_target_id})` : ''}.`,
      status: 'observed',
      properties: [
        { name: 'package_id', value: a.package_id },
        { name: 'version_name', value: a.version_name ?? 'unmeasured' },
        { name: 'repo_catalog_rev', value: String(a.repo_catalog_rev ?? 'unmeasured') },
        { name: 'live_site_rev', value: String(a.live_site_rev ?? 'absent') },
        { name: 'handover_target_id', value: a.handover_target_id ?? '' },
      ],
    })),
  ...SEEDED_APP_STORE_SYNC_SNAPSHOT.correspondences
    .filter((c) => c.relation_type === 'exact-match' || c.relation_type === 'handover-pair')
    .map((c): SeededObject => ({
      domainId: 'app-store-sync',
      objectType: 'AppCorrespondence',
      primaryKey: c.mapping_id,
      title: `${c.relation_type}: ${c.package_id ?? c.site_key ?? c.mapping_id}`,
      summary: `Correspondence ${c.mapping_id} (${c.relation_type}, confidence=${c.confidence}). Evidence: ${c.evidence_ref}.`,
      status: 'observed',
      properties: [
        { name: 'mapping_id', value: c.mapping_id },
        { name: 'relation_type', value: c.relation_type },
        { name: 'package_id', value: c.package_id ?? '' },
        { name: 'site_key', value: c.site_key ?? '' },
        { name: 'classification_code', value: c.classification_code ?? '' },
      ],
    })),
  ...REALTIME_WIKI_FEATURED_ANCHORS.map((a): SeededObject => ({
    domainId: 'realtime-telemetry',
    objectType: a.objectType,
    primaryKey: a.primaryKey,
    title: a.title,
    summary: a.summary,
    status: 'observed',
    properties: a.properties.map((p) => ({ name: p.name, value: p.value })),
  })),
  ...TOKYO_STATION_WIKI_FEATURED_ANCHORS.map((a): SeededObject => ({
    domainId: 'tokyo-station-twin',
    objectType: a.objectType,
    primaryKey: a.primaryKey,
    title: a.title,
    summary: a.summary,
    status: a.status,
    properties: a.properties.map((p) => ({ name: p.name, value: p.value })),
  })),
  ...SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS.map((a): SeededObject => ({
    domainId: 'tokyo-dynamic-mobility',
    objectType: a.objectType,
    primaryKey: a.primaryKey,
    title: a.title,
    summary: a.summary,
    status: a.status,
    properties: a.properties.map((p) => ({ name: p.name, value: p.value })),
  })),
  ...BUILDING_BIM_WIKI_FEATURED_ANCHORS.map((a): SeededObject => ({
    domainId: 'tatemono-bim-fudosan',
    objectType: a.objectType,
    primaryKey: a.primaryKey,
    title: a.title,
    summary: a.summary,
    status: a.status,
    properties: a.properties.map((p) => ({ name: p.name, value: p.value })),
  })),
  ...GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.map((a): SeededObject => ({
    domainId: 'sekai-tatemono-bim',
    objectType: a.objectType,
    primaryKey: a.primaryKey,
    title: a.title,
    summary: a.summary,
    status: a.status,
    properties: a.properties.map((p) => ({ name: p.name, value: p.value })),
  })),
];

function findSeeded(domain: string, objectType: string, pk: string): SeededObject | undefined {
  return SEEDED_OBJECTS.find((o) => o.domainId === domain && o.objectType === objectType && o.primaryKey === pk);
}

function wikiLink(linkType: string, relationKind: string, targetDomain: string, targetType: string, targetPk: string, targetTitle: string, evidenceStatus: WikiLink['evidenceStatus']): WikiLink {
  return {
    linkType, relationKind, targetDomain, targetType, targetPk, targetTitle,
    targetHref: wikiHref(targetDomain, targetType, targetPk),
    crossDomain: false, evidenceStatus,
  };
}

function outboundFor(domain: string, objectType: string, pk: string): WikiLink[] {
  const links: WikiLink[] = [];
  const entry = getDomainEntry(domain);
  if (entry) {
    for (const lt of entry.linkTypes) {
      if (lt.fromDomain === domain && lt.fromType === objectType) {
        const targetPk = lt.toType.toLowerCase() + '-root';
        links.push({ ...wikiLink(lt.apiName, lt.relationKind, lt.toDomain, lt.toType, targetPk, lt.toType + ' (schema)', lt.evidenceStatus), crossDomain: lt.crossDomain });
      }
    }
  }
  for (const b of CROSS_DOMAIN_BRIDGES) {
    if (b.fromDomain === domain && b.fromType === objectType) {
      const targetPk = b.toType.toLowerCase() + '-root';
      links.push({ ...wikiLink(b.apiName, b.relationKind, b.toDomain, b.toType, targetPk, b.toType + ' (schema)', b.evidenceStatus), crossDomain: true });
    }
  }
  if (domain === 'position-map' && objectType === 'PositioningSubject') {
    for (const s of canonicalPositionMap.subjects) {
      if (s.id === pk) continue;
      links.push(wikiLink('subject-compared-in-map', 'compared-with', 'position-map', 'PositioningSubject', s.id, s.label, 'observed'));
    }
    links.push({ ...wikiLink('msc-classifies-subject', 'classified-by', 'mathematics', 'Msc2020Code', '00A05', 'Mathematics in general (00A05)', 'schema-bridge'), crossDomain: true });
  }
  if (domain === 'value-chain' && objectType === 'SupplyChainBenchmark') {
    const datum = VALUE_CHAIN_DATA.find((d) => d.chainId === pk);
    if (datum) {
      links.push(wikiLink('benchmark-has-node', 'has-node', 'value-chain', 'ValueChainNode', pk + ':creator', datum.chainLabel + ' creator', 'observed'));
    }
  }
  if (domain === 'mathematics' && objectType === 'Msc2020Code' && pk === '00A05') {
    links.push({ ...wikiLink('msc-classifies-subject', 'classifies', 'position-map', 'PositioningSubject', 'kotoba', 'Kotoba OaC', 'schema-bridge'), crossDomain: true });
  }
  if (domain === 'app-store-sync' && objectType === 'StoreCatalogApp') {
    for (const c of SEEDED_APP_STORE_SYNC_SNAPSHOT.correspondences) {
      if (c.package_id === pk && (c.relation_type === 'exact-match' || c.relation_type === 'handover-pair')) {
        links.push(wikiLink('correspondence-links-store-app', c.relation_type, 'app-store-sync', 'AppCorrespondence', c.mapping_id, c.mapping_id, 'observed'));
      }
    }
  }
  if (domain === 'app-store-sync' && objectType === 'AppCorrespondence') {
    const corr = SEEDED_APP_STORE_SYNC_SNAPSHOT.correspondences.find((c) => c.mapping_id === pk);
    if (corr?.package_id && ['network.itonami.shirohan', 'network.itonami.hiring', 'network.itonami.yotei', 'network.awai.drive'].includes(corr.package_id)) {
      links.push(wikiLink('correspondence-links-store-app', 'links-store-app', 'app-store-sync', 'StoreCatalogApp', corr.package_id, corr.package_id, 'observed'));
    }
  }
  if (domain === 'realtime-telemetry' && objectType === 'SpaceWeatherObservation' && pk === 'noaa-swpc-latest') {
    links.push(wikiLink('realtime-space-weather-affects-scale', 'affects-scale', 'realtime-telemetry', 'OrbitalStation', 'iss-25544', 'ISS (ZARYA) — NORAD 25544', 'observed'));
    links.push(wikiLink('realtime-space-weather-affects-scale', 'affects-scale', 'realtime-telemetry', 'OrbitalStation', 'css-48274', 'CSS (TIANHE) — NORAD 48274', 'observed'));
  }
  if (domain === 'realtime-telemetry' && objectType === 'OrbitalStation') {
    links.push(wikiLink('realtime-space-weather-affects-scale', 'monitored-by', 'realtime-telemetry', 'SpaceWeatherObservation', 'noaa-swpc-latest', 'NOAA SWPC Space Weather Observation (Latest)', 'observed'));
  }
  if (domain === 'tokyo-station-twin') {
    for (const al of TOKYO_STATION_WIKI_ANCHOR_LINKS) {
      if (al.fromType === objectType && al.fromPk === pk) {
        links.push({
          ...wikiLink(al.linkType, al.relationKind, al.toDomain, al.toType, al.toPk, al.toTitle, al.evidenceStatus),
          crossDomain: al.crossDomain,
        });
      }
    }
  }
  if (domain === 'tokyo-dynamic-mobility') {
    for (const al of SEAMLESS_MOBILITY_WIKI_ANCHOR_LINKS) {
      if (al.fromType === objectType && al.fromPk === pk) {
        links.push({
          ...wikiLink(al.linkType, al.relationKind, al.toDomain, al.toType, al.toPk, al.toTitle, al.evidenceStatus),
          crossDomain: al.crossDomain,
        });
      }
    }
  }
  if (domain === 'tatemono-bim-fudosan') {
    for (const al of BUILDING_BIM_WIKI_ANCHOR_LINKS) {
      if (al.fromType === objectType && al.fromPk === pk) {
        links.push({
          ...wikiLink(al.linkType, al.relationKind, al.toDomain, al.toType, al.toPk, al.toTitle, al.evidenceStatus),
          crossDomain: al.crossDomain,
        });
      }
    }
  }
  if (domain === 'sekai-tatemono-bim') {
    for (const al of GLOBAL_BUILDING_WIKI_ANCHOR_LINKS) {
      if (al.fromType === objectType && al.fromPk === pk) {
        links.push({
          ...wikiLink(al.linkType, al.relationKind, al.toDomain, al.toType, al.toPk, al.toTitle, al.evidenceStatus),
          crossDomain: al.crossDomain,
        });
      }
    }
  }
  const seen = new Set<string>();
  return links.filter((l) => {
    const key = l.linkType + '|' + l.targetHref;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.targetHref.localeCompare(b.targetHref));
}

function inboundFor(domain: string, objectType: string, pk: string): WikiLink[] {
  if (domain === 'position-map' && objectType === 'PositioningSubject') {
    const self = canonicalPositionMap.subjects.find((s) => s.id === pk);
    if (!self) return [];
    const links = canonicalPositionMap.subjects.filter((s) => s.id !== pk).map((s) => wikiLink('subject-compared-in-map', 'compared-with', 'position-map', 'PositioningSubject', s.id, s.label, 'observed'));
    if (pk === 'kotoba') {
      links.push({ ...wikiLink('msc-classifies-subject', 'classifies', 'mathematics', 'Msc2020Code', '00A05', 'Mathematics in general (00A05)', 'schema-bridge'), crossDomain: true });
    }
    return links.sort((a, b) => a.targetHref.localeCompare(b.targetHref));
  }
  if (domain === 'mathematics' && objectType === 'Msc2020Code' && pk === '00A05') {
    return canonicalPositionMap.subjects.map((s) => ({ ...wikiLink('msc-classifies-subject', 'classified-by', 'position-map', 'PositioningSubject', s.id, s.label, 'schema-bridge'), crossDomain: true }));
  }
  if (domain === 'value-chain' && objectType === 'ValueChainNode' && pk.endsWith(':creator')) {
    const chainId = pk.slice(0, -':creator'.length);
    const datum = VALUE_CHAIN_DATA.find((d) => d.chainId === chainId);
    if (datum) return [wikiLink('benchmark-has-node', 'has-node', 'value-chain', 'SupplyChainBenchmark', chainId, datum.chainLabel, 'observed')];
  }
  if (domain === 'app-store-sync' && objectType === 'AppCorrespondence') {
    const corr = SEEDED_APP_STORE_SYNC_SNAPSHOT.correspondences.find((c) => c.mapping_id === pk);
    if (corr?.package_id && ['network.itonami.shirohan', 'network.itonami.hiring', 'network.itonami.yotei', 'network.awai.drive'].includes(corr.package_id)) {
      return [wikiLink('correspondence-links-store-app', corr.relation_type, 'app-store-sync', 'StoreCatalogApp', corr.package_id, corr.package_id, 'observed')];
    }
  }
  if (domain === 'realtime-telemetry' && objectType === 'SpaceWeatherObservation' && pk === 'noaa-swpc-latest') {
    return [
      wikiLink('realtime-space-weather-affects-scale', 'monitored-by', 'realtime-telemetry', 'OrbitalStation', 'iss-25544', 'ISS (ZARYA) — NORAD 25544', 'observed'),
      wikiLink('realtime-space-weather-affects-scale', 'monitored-by', 'realtime-telemetry', 'OrbitalStation', 'css-48274', 'CSS (TIANHE) — NORAD 48274', 'observed'),
    ];
  }
  if (domain === 'realtime-telemetry' && objectType === 'OrbitalStation') {
    return [wikiLink('realtime-space-weather-affects-scale', 'affects-scale', 'realtime-telemetry', 'SpaceWeatherObservation', 'noaa-swpc-latest', 'NOAA SWPC Space Weather Observation (Latest)', 'observed')];
  }
  if (domain === 'tokyo-station-twin') {
    const links = TOKYO_STATION_WIKI_ANCHOR_LINKS
      .filter((al) => al.toDomain === 'tokyo-station-twin' && al.toType === objectType && al.toPk === pk)
      .map((al) => {
        const src = TOKYO_STATION_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        return wikiLink(al.linkType, al.relationKind, 'tokyo-station-twin', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus);
      });
    for (const al of SEAMLESS_MOBILITY_WIKI_ANCHOR_LINKS) {
      if (al.toDomain === 'tokyo-station-twin' && al.toType === objectType && al.toPk === pk) {
        const src = SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        links.push({
          ...wikiLink(al.linkType, al.relationKind, 'tokyo-dynamic-mobility', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus),
          crossDomain: true,
        });
      }
    }
    for (const al of BUILDING_BIM_WIKI_ANCHOR_LINKS) {
      if (al.toDomain === 'tokyo-station-twin' && al.toType === objectType && al.toPk === pk) {
        const src = BUILDING_BIM_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        links.push({
          ...wikiLink(al.linkType, al.relationKind, 'tatemono-bim-fudosan', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus),
          crossDomain: true,
        });
      }
    }
    return links.sort((a, b) => a.targetHref.localeCompare(b.targetHref));
  }
  if (domain === 'tokyo-dynamic-mobility') {
    const links = SEAMLESS_MOBILITY_WIKI_ANCHOR_LINKS
      .filter((al) => al.toDomain === 'tokyo-dynamic-mobility' && al.toType === objectType && al.toPk === pk)
      .map((al) => {
        const src = SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        return wikiLink(al.linkType, al.relationKind, 'tokyo-dynamic-mobility', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus);
      });
    for (const al of BUILDING_BIM_WIKI_ANCHOR_LINKS) {
      if (al.toDomain === 'tokyo-dynamic-mobility' && al.toType === objectType && al.toPk === pk) {
        const src = BUILDING_BIM_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        links.push({
          ...wikiLink(al.linkType, al.relationKind, 'tatemono-bim-fudosan', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus),
          crossDomain: true,
        });
      }
    }
    return links.sort((a, b) => a.targetHref.localeCompare(b.targetHref));
  }
  if (domain === 'tatemono-bim-fudosan') {
    const links = BUILDING_BIM_WIKI_ANCHOR_LINKS
      .filter((al) => al.toDomain === 'tatemono-bim-fudosan' && al.toType === objectType && al.toPk === pk)
      .map((al) => {
        const src = BUILDING_BIM_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        return wikiLink(al.linkType, al.relationKind, 'tatemono-bim-fudosan', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus);
      });
    for (const al of GLOBAL_BUILDING_WIKI_ANCHOR_LINKS) {
      if (al.toDomain === 'tatemono-bim-fudosan' && al.toType === objectType && al.toPk === pk) {
        const src = GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        links.push({
          ...wikiLink(al.linkType, al.relationKind, 'sekai-tatemono-bim', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus),
          crossDomain: true,
        });
      }
    }
    return links.sort((a, b) => a.targetHref.localeCompare(b.targetHref));
  }
  if (domain === 'sekai-tatemono-bim') {
    return GLOBAL_BUILDING_WIKI_ANCHOR_LINKS
      .filter((al) => al.toDomain === 'sekai-tatemono-bim' && al.toType === objectType && al.toPk === pk)
      .map((al) => {
        const src = GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.find((a) => a.objectType === al.fromType && a.primaryKey === al.fromPk);
        return wikiLink(al.linkType, al.relationKind, 'sekai-tatemono-bim', al.fromType, al.fromPk, src ? src.title : al.fromPk, al.evidenceStatus);
      })
      .sort((a, b) => a.targetHref.localeCompare(b.targetHref));
  }
  return [];
}

export const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;

export function resolveWikiObject(domain: string, objectType: string, pk: string): WikiResolveResult {
  if (!isValidDomainSlug(domain)) return { ok: false, status: 400, error: 'invalid-domain', detail: 'domain segment must be a lowercase slug' };
  const realtimeTypeMatch = domain === 'realtime-telemetry'
    ? /^:realtime\/(SeismicEvent|EarthEvent|SpaceWeatherObservation|OrbitalStation)$/.exec(objectType)
    : null;
  const subEarthTypeMatch = domain === 'tokyo-station-twin'
    ? /^:(?:geo|kensetsu|supply|unspsc|legal|gyosei)\/(Building|RoadSegment|TrafficSign|ConstructionSite|HeavyEquipment|CommodityUnspsc|StatuteArticle|Tender)$/.exec(objectType)
    : null;
  const dynamicMobilityTypeMatch = domain === 'tokyo-dynamic-mobility'
    ? /^:(?:weather|event|flow|geo|traffic|mobility|keshiki|vehicle|legal)\/(JmaObservation|PedestrianMeshDensity|UndergroundPassage|TransitVehicle|DetectedVehicleHypothesis|VehicleModel|RecallNotice|RoadLinkTelemetry|StatuteArticle)$/.exec(objectType)
    : null;
  const buildingBimTypeMatch = domain === 'tatemono-bim-fudosan'
    ? /^:(?:bim|setsubi|kenchiku|tochi|fudosan|kanri|hozen|tenant|keiyaku|hoken|risk|esg|legal)\/(Building|BuildingBim|EquipmentAsset|StatutoryInspection|BuildingContract|InsurancePolicy|BuildingInsurance|OwnershipValuation|TenantAnchor|StatuteArticle)$/.exec(objectType)
    : null;
  const normalizedBuildingBimType = buildingBimTypeMatch
    ? (buildingBimTypeMatch[1] === 'Building'
      ? 'BuildingBim'
      : buildingBimTypeMatch[1] === 'InsurancePolicy'
        ? 'BuildingInsurance'
        : buildingBimTypeMatch[1]!)
    : null;
  const globalBimTypeMatch = domain === 'sekai-tatemono-bim'
    ? /^:(?:sekai-bim|weather)\/(GlobalBuilding|GlobalBuildingBim|RegionHub|GlobalRegionHub|Iso19650GleifCrosswalk|GlobalCrosswalk|CountryBridge|StatuteCrosswalk|JurisdictionStatuteCrosswalk|GlobalCityObservation|GlobalCityWeather)$/.exec(objectType)
    : null;
  const normalizedGlobalBimType = globalBimTypeMatch
    ? (globalBimTypeMatch[1] === 'GlobalBuilding'
      ? 'GlobalBuildingBim'
      : globalBimTypeMatch[1] === 'RegionHub'
        ? 'GlobalRegionHub'
        : globalBimTypeMatch[1] === 'Iso19650GleifCrosswalk'
          ? 'GlobalCrosswalk'
          : globalBimTypeMatch[1] === 'StatuteCrosswalk'
            ? 'JurisdictionStatuteCrosswalk'
            : globalBimTypeMatch[1] === 'GlobalCityObservation'
              ? 'GlobalCityWeather'
              : globalBimTypeMatch[1]!)
    : null;
  const normalizedObjectType = realtimeTypeMatch
    ? realtimeTypeMatch[1]!
    : subEarthTypeMatch
      ? subEarthTypeMatch[1]!
      : dynamicMobilityTypeMatch
        ? dynamicMobilityTypeMatch[1]!
        : normalizedBuildingBimType
          ? normalizedBuildingBimType
          : normalizedGlobalBimType
            ? normalizedGlobalBimType
            : objectType;
  if (!SEGMENT_RE.test(normalizedObjectType) || !SEGMENT_RE.test(pk)) return { ok: false, status: 400, error: 'invalid-object-segment', detail: 'objectType and primary key segments are invalid' };
  const entry = getDomainEntry(domain);
  if (!entry) return { ok: false, status: 404, error: 'unknown-domain', detail: 'unknown domain: ' + domain };
  const typeDef = entry.objectTypes.find((t) => t.apiName === normalizedObjectType);
  const seeded = findSeeded(domain, normalizedObjectType, pk);
  const isSchemaRoot = pk === normalizedObjectType.toLowerCase() + '-root';
  if (!typeDef && !seeded) return { ok: false, status: 404, error: 'unknown-object-type', detail: 'unknown objectType for domain ' + domain + ': ' + normalizedObjectType };
  if (!seeded && !isSchemaRoot) {
    return { ok: false, status: 404, error: 'unknown-object', detail: 'no verified public row for ' + domain + '/' + normalizedObjectType + '/' + pk + ' (metadata-only domains expose schema pages, not fabricated rows)' };
  }
  const title = seeded ? seeded.title : entry.displayName + ' ' + normalizedObjectType + ' (schema)';
  const summary = seeded ? seeded.summary : (typeDef ? typeDef.description + ' Schema page for the ' + entry.displayName + ' domain. ' + entry.queryabilityReason : entry.description);
  const status: WikiObjectCard['status'] = seeded ? seeded.status : 'schema-bridge';
  const properties = seeded ? seeded.properties : [
    { name: 'objectType', value: normalizedObjectType },
    { name: 'primaryKey', value: typeDef ? typeDef.primaryKey : pk },
    { name: 'displayProperty', value: typeDef ? typeDef.displayProperty : 'displayName' },
    { name: 'domainId', value: domain },
  ];
  const pkField = typeDef ? typeDef.primaryKey : 'id';
  const sqlQuery = "SELECT * FROM " + normalizedObjectType + " WHERE " + pkField + " = '" + pk.replace(/'/g, "''") + "' LIMIT 20";
  const card: WikiObjectCard = {
    schema: OBJECT_WIKI_SCHEMA,
    rid: objectRid(domain, normalizedObjectType, pk),
    domainId: domain,
    objectType: normalizedObjectType,
    primaryKey: pk,
    title,
    summary,
    status,
    properties,
    provenance: {
      basisCid: entry.basisCid,
      sourceRepo: entry.sourceRepo,
      sourceRef: entry.sourceRef,
      license: entry.license,
      observedAt: entry.observedAt,
      executionPlane: entry.storagePlane,
    },
    outboundLinks: outboundFor(domain, normalizedObjectType, pk),
    inboundLinks: inboundFor(domain, normalizedObjectType, pk),
    searchAroundLinks: [
      { linkType: 'search-around', href: '/api/v2/ontologies/' + encodeURIComponent(entry.rid) + '/searchAround?objectType=' + encodeURIComponent(normalizedObjectType) + '&pk=' + encodeURIComponent(pk) },
    ],
    sqlQuery,
    orbitHref: entry.basisCid ? '/ontology/viewer?cid=' + encodeURIComponent(entry.basisCid) : '/ontology/viewer',
    queryability: entry.queryability,
    queryabilityReason: entry.queryabilityReason,
  };
  return { ok: true, card };
}

export type WikiSearchInput = { query: string; domain?: string; objectType?: string; limit?: number };
export type WikiSearchResult = { ok: true; hits: WikiSearchHit[]; total: number } | WikiResolveError;

export function searchWikiObjects(input: WikiSearchInput): WikiSearchResult {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (query.length === 0) return { ok: false, status: 400, error: 'missing-query', detail: 'q query parameter is required' };
  if (query.length > WIKI_SEARCH_MAX_QUERY_CHARS) return { ok: false, status: 400, error: 'query-too-long', detail: 'q must be at most ' + WIKI_SEARCH_MAX_QUERY_CHARS + ' characters' };
  const limit = input.limit === undefined ? 20 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > WIKI_SEARCH_MAX_LIMIT) return { ok: false, status: 400, error: 'invalid-limit', detail: 'limit must be an integer between 1 and ' + WIKI_SEARCH_MAX_LIMIT };
  if (input.domain !== undefined && !isValidDomainSlug(input.domain)) return { ok: false, status: 400, error: 'invalid-domain', detail: 'domain filter must be a lowercase slug' };
  if (input.domain !== undefined && !getDomainEntry(input.domain)) return { ok: false, status: 404, error: 'unknown-domain', detail: 'unknown domain: ' + input.domain };
  if (input.objectType !== undefined && !SEGMENT_RE.test(input.objectType)) return { ok: false, status: 400, error: 'invalid-object-type', detail: 'objectType filter is invalid' };
  const needle = query.toLowerCase();
  const hits: WikiSearchHit[] = [];
  for (const o of SEEDED_OBJECTS) {
    if (input.domain && o.domainId !== input.domain) continue;
    if (input.objectType && o.objectType !== input.objectType) continue;
    const hay = (o.primaryKey + ' ' + o.title + ' ' + o.summary).toLowerCase();
    if (hay.includes(needle)) hits.push({ domainId: o.domainId, objectType: o.objectType, primaryKey: o.primaryKey, title: o.title, kind: 'object', href: wikiHref(o.domainId, o.objectType, o.primaryKey) });
  }
  for (const e of DOMAIN_CATALOG) {
    if (input.domain && e.domainId !== input.domain) continue;
    const domainHay = (e.domainId + ' ' + e.displayName + ' ' + e.displayNameJa + ' ' + e.description).toLowerCase();
    if (domainHay.includes(needle)) hits.push({ domainId: e.domainId, objectType: e.objectTypes[0]!.apiName, primaryKey: e.objectTypes[0]!.apiName.toLowerCase() + '-root', title: e.displayName, kind: 'domain', href: wikiHref(e.domainId, e.objectTypes[0]!.apiName, e.objectTypes[0]!.apiName.toLowerCase() + '-root') });
    for (const t of e.objectTypes) {
      if (input.objectType && t.apiName !== input.objectType) continue;
      if ((t.apiName + ' ' + t.description).toLowerCase().includes(needle)) hits.push({ domainId: e.domainId, objectType: t.apiName, primaryKey: t.apiName.toLowerCase() + '-root', title: t.apiName + ' (schema)', kind: 'schema', href: wikiHref(e.domainId, t.apiName, t.apiName.toLowerCase() + '-root') });
    }
  }
  hits.sort((a, b) => (a.href < b.href ? -1 : a.href > b.href ? 1 : 0));
  const deduped = hits.filter((h, i) => i === 0 || hits[i - 1]!.href !== h.href);
  return { ok: true, hits: deduped.slice(0, limit), total: deduped.length };
}

export function listSeededWikiObjects(): ReadonlyArray<{ domainId: string; objectType: string; primaryKey: string; title: string }> {
  return SEEDED_OBJECTS.map((o) => ({ domainId: o.domainId, objectType: o.objectType, primaryKey: o.primaryKey, title: o.title }));
}

