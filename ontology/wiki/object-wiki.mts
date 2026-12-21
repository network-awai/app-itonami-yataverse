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

function wikiHref(domain: string, objectType: string, pk: string): string {
  return '/objects/' + encodeURIComponent(domain) + '/' + encodeURIComponent(objectType) + '/' + encodeURIComponent(pk);
}

function objectRid(domain: string, objectType: string, pk: string): string {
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
  return [];
}

const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;

export function resolveWikiObject(domain: string, objectType: string, pk: string): WikiResolveResult {
  if (!isValidDomainSlug(domain)) return { ok: false, status: 400, error: 'invalid-domain', detail: 'domain segment must be a lowercase slug' };
  if (!SEGMENT_RE.test(objectType) || !SEGMENT_RE.test(pk)) return { ok: false, status: 400, error: 'invalid-object-segment', detail: 'objectType and primary key segments are invalid' };
  const entry = getDomainEntry(domain);
  if (!entry) return { ok: false, status: 404, error: 'unknown-domain', detail: 'unknown domain: ' + domain };
  const typeDef = entry.objectTypes.find((t) => t.apiName === objectType);
  const seeded = findSeeded(domain, objectType, pk);
  const isSchemaRoot = pk === objectType.toLowerCase() + '-root';
  if (!typeDef && !seeded) return { ok: false, status: 404, error: 'unknown-object-type', detail: 'unknown objectType for domain ' + domain + ': ' + objectType };
  if (!seeded && !isSchemaRoot) {
    return { ok: false, status: 404, error: 'unknown-object', detail: 'no verified public row for ' + domain + '/' + objectType + '/' + pk + ' (metadata-only domains expose schema pages, not fabricated rows)' };
  }
  const title = seeded ? seeded.title : entry.displayName + ' ' + objectType + ' (schema)';
  const summary = seeded ? seeded.summary : (typeDef ? typeDef.description + ' Schema page for the ' + entry.displayName + ' domain. ' + entry.queryabilityReason : entry.description);
  const status: WikiObjectCard['status'] = seeded ? seeded.status : 'schema-bridge';
  const properties = seeded ? seeded.properties : [
    { name: 'objectType', value: objectType },
    { name: 'primaryKey', value: typeDef ? typeDef.primaryKey : pk },
    { name: 'displayProperty', value: typeDef ? typeDef.displayProperty : 'displayName' },
    { name: 'domainId', value: domain },
  ];
  const pkField = typeDef ? typeDef.primaryKey : 'id';
  const sqlQuery = "SELECT * FROM " + objectType + " WHERE " + pkField + " = '" + pk.replace(/'/g, "''") + "' LIMIT 20";
  const card: WikiObjectCard = {
    schema: OBJECT_WIKI_SCHEMA,
    rid: objectRid(domain, objectType, pk),
    domainId: domain,
    objectType,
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
    outboundLinks: outboundFor(domain, objectType, pk),
    inboundLinks: inboundFor(domain, objectType, pk),
    searchAroundLinks: [
      { linkType: 'search-around', href: '/api/v2/ontologies/' + encodeURIComponent(entry.rid) + '/searchAround?objectType=' + encodeURIComponent(objectType) + '&pk=' + encodeURIComponent(pk) },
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

