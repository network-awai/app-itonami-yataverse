// Per-row Wiki resolver and search for jinbutsu-chishiki and intellectual-lineage (codex:AWAI-5028).
// Pure, deterministic, zero-network, and basisCid-driven against verified ontology snapshots.
// Guardrails: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false,
// piiExcluded=true, fullTextBytesHeld=0, zero influence percentages, rankings, or psychometric scores.
import { getDomainEntry } from '../catalog/domain-catalog.mts';
import {
  OBJECT_WIKI_SCHEMA,
  SEGMENT_RE,
  WIKI_SEARCH_MAX_LIMIT,
  objectRid,
  wikiHref,
  type WikiCardGuards,
  type WikiCardSection,
  type WikiCardSectionItem,
  type WikiLink,
  type WikiObjectCard,
  type WikiResolveResult,
  type WikiSearchHit,
} from './object-wiki.mts';

export const LIVE_KOTOBA_WIKI_DOMAINS = Object.freeze(['jinbutsu-chishiki', 'intellectual-lineage'] as const);
export type LiveKotobaWikiDomainId = (typeof LIVE_KOTOBA_WIKI_DOMAINS)[number];

export type SnapshotTableLike = { rows: ReadonlyArray<Record<string, unknown>> };
export type SnapshotTablesLike = ReadonlyMap<string, SnapshotTableLike>;
export type KotobaWikiSnapshots = {
  jinbutsu?: SnapshotTablesLike | null;
  lineage?: SnapshotTablesLike | null;
};

export const KOTOBA_WIKI_GUARDS: WikiCardGuards = Object.freeze({
  proposalOnly: true,
  grantsAuthority: false,
  dataEqualsAuthority: false,
  piiExcluded: true,
  fullTextBytesHeld: 0,
});

const OBSERVED_EVIDENCE_STATUSES = new Set([
  'checked-primary-source',
  'observed-explicit-ref',
  'formal-implementation',
  'checked-official-profile',
  'checked-in-repo-citation',
]);

const GUARDRAIL_PROPERTIES: ReadonlyArray<{ name: string; value: string }> = Object.freeze([
  { name: 'piiExcluded', value: 'true' },
  { name: 'fullTextBytesHeld', value: '0' },
  { name: 'dataEqualsAuthority', value: 'false' },
]);

const GUARDRAIL_NOTE = 'Proposal-only (Data != Authority). piiExcluded=true, fullTextBytesHeld=0. Zero influence percentages, person rankings, or psychometric scores.';

export function isLiveKotobaWikiDomain(domain: string): domain is LiveKotobaWikiDomainId {
  return domain === 'jinbutsu-chishiki' || domain === 'intellectual-lineage';
}

function getTableRows(tables: SnapshotTablesLike | null | undefined, name: string): ReadonlyArray<Record<string, unknown>> {
  if (!tables) return [];
  return tables.get(name.toLowerCase())?.rows ?? tables.get(name)?.rows ?? [];
}

function str(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return String(value);
  return '';
}

function optNum(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function mapEvidenceStatus(raw: unknown): WikiObjectCard['status'] {
  const s = str(raw);
  return OBSERVED_EVIDENCE_STATUSES.has(s) ? 'observed' : 'hypothesis';
}

function bilingualTitle(en: unknown, ja: unknown, fallback: string): string {
  const e = str(en);
  const j = str(ja);
  if (e && j && e !== j) return `${e} (${j})`;
  return e || j || fallback;
}

function safeExternalUrl(raw: unknown): string | undefined {
  const s = str(raw);
  if (!s) return undefined;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return s;
    return undefined;
  } catch {
    return undefined;
  }
}

function sqlLiteral(pk: string): string {
  return "'" + pk.replace(/'/g, "''") + "'";
}

function dedupeAndSortLinks(links: WikiLink[]): WikiLink[] {
  const seen = new Set<string>();
  const out: WikiLink[] = [];
  for (const link of links) {
    const key = link.linkType + '|' + link.targetHref;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  return out.sort((a, b) => {
    if (a.targetHref !== b.targetHref) return a.targetHref < b.targetHref ? -1 : 1;
    if (a.linkType !== b.linkType) return a.linkType < b.linkType ? -1 : 1;
    return 0;
  });
}

function makeLink(
  linkType: string,
  relationKind: string,
  targetDomain: string,
  targetType: string,
  targetPk: string,
  targetTitle: string,
  evidenceStatus: WikiLink['evidenceStatus'],
  crossDomain: boolean,
): WikiLink {
  return {
    linkType,
    relationKind,
    targetDomain,
    targetType,
    targetPk,
    targetTitle,
    targetHref: wikiHref(targetDomain, targetType, targetPk),
    crossDomain,
    evidenceStatus,
  };
}

function uniqueProps(entries: ReadonlyArray<{ name: string; value: string }>): { name: string; value: string }[] {
  const seen = new Set<string>();
  const out: { name: string; value: string }[] = [];
  for (const e of entries) {
    if (seen.has(e.name)) continue;
    seen.add(e.name);
    out.push({ name: e.name, value: e.value });
  }
  return out;
}

function addPropIfPresent(list: { name: string; value: string }[], name: string, value: unknown): void {
  const s = str(value);
  if (s) list.push({ name, value: s });
}

function buildCard(input: {
  domain: LiveKotobaWikiDomainId;
  objectType: string;
  pk: string;
  pkColumn: string;
  title: string;
  summary: string;
  status: WikiObjectCard['status'];
  properties: ReadonlyArray<{ name: string; value: string }>;
  outboundLinks: WikiLink[];
  inboundLinks: WikiLink[];
  sections: WikiCardSection[];
  basisCidOverride?: string | null;
}): WikiObjectCard {
  const entry = getDomainEntry(input.domain)!;
  const basisCid = input.basisCidOverride ?? entry.basisCid;
  const props = uniqueProps([...input.properties, ...GUARDRAIL_PROPERTIES]);
  return {
    schema: OBJECT_WIKI_SCHEMA,
    rid: objectRid(input.domain, input.objectType, input.pk),
    domainId: input.domain,
    objectType: input.objectType,
    primaryKey: input.pk,
    title: input.title,
    summary: input.summary,
    status: input.status,
    properties: props,
    provenance: {
      basisCid,
      sourceRepo: entry.sourceRepo,
      sourceRef: entry.sourceRef,
      license: entry.license,
      observedAt: entry.observedAt,
      executionPlane: entry.storagePlane,
    },
    outboundLinks: dedupeAndSortLinks(input.outboundLinks),
    inboundLinks: dedupeAndSortLinks(input.inboundLinks),
    searchAroundLinks: [
      {
        linkType: 'search-around',
        href:
          '/api/v2/ontologies/'
          + encodeURIComponent(entry.rid)
          + '/searchAround?objectType='
          + encodeURIComponent(input.objectType)
          + '&pk='
          + encodeURIComponent(input.pk),
      },
    ],
    sqlQuery: `SELECT * FROM ${input.objectType} WHERE ${input.pkColumn} = ${sqlLiteral(input.pk)} LIMIT 20`,
    orbitHref: basisCid ? '/ontology/viewer?cid=' + encodeURIComponent(basisCid) : '/ontology/viewer',
    queryability: entry.queryability,
    queryabilityReason: entry.queryabilityReason,
    guards: KOTOBA_WIKI_GUARDS,
    sections: input.sections.filter((s) => s.items.length > 0),
  };
}

function indexByKey(rows: ReadonlyArray<Record<string, unknown>>, keyCol: string): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const k = str(r[keyCol]);
    if (k && !map.has(k)) map.set(k, r);
  }
  return map;
}

function formatYearSpan(start: unknown, end: unknown): string {
  const s = optNum(start);
  const e = optNum(end);
  if (s !== null && e !== null) return `${s}-${e}`;
  if (s !== null) return `${s}-present`;
  if (e !== null) return `-${e}`;
  return 'undated';
}

function resolveJinbutsuDomain(
  objectType: string,
  pk: string,
  snapshots: KotobaWikiSnapshots,
  basisCidOverride?: string | null,
): WikiResolveResult {
  const jc = snapshots.jinbutsu;
  if (!jc) {
    return { ok: false, status: 404, error: 'unknown-object', detail: `snapshot unavailable for jinbutsu-chishiki/${objectType}/${pk}` };
  }
  const il = snapshots.lineage;
  const jinbutsuRows = getTableRows(jc, 'Jinbutsu');
  const soshikiRows = getTableRows(jc, 'Soshiki');
  const bunyaRows = getTableRows(jc, 'JinbutsuBunya');
  const shozokuRows = getTableRows(jc, 'ShozokuKankei');
  const factoidRows = getTableRows(jc, 'EikyoFactoid');
  const shuttenRows = getTableRows(jc, 'JinbutsuShutten');
  const kenkyuRows = getTableRows(jc, 'KenkyuKonkyo');
  const shisoukaRows = getTableRows(il, 'Shisouka');

  const jinbutsuById = indexByKey(jinbutsuRows, 'jinbutsuId');
  const soshikiById = indexByKey(soshikiRows, 'soshikiId');
  const bunyaById = indexByKey(bunyaRows, 'bunyaId');
  const shisoukaById = indexByKey(shisoukaRows, 'shisoukaId');

  const figureTitle = (id: string) => {
    const r = jinbutsuById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };
  const orgTitle = (id: string) => {
    const r = soshikiById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };
  const bunyaTitle = (id: string) => {
    const r = bunyaById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };
  const thinkerTitle = (id: string) => {
    const r = shisoukaById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };

  if (objectType === 'Jinbutsu') {
    const row = jinbutsuById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/Jinbutsu/${pk}` };
    const title = bilingualTitle(row.nameEn, row.nameJa, pk);
    const primaryRole = str(row.primaryRole);
    const summary = str(row.publicSummary) || (primaryRole ? `${title} (${primaryRole})` : title);
    const affiliations = shozokuRows
      .filter((r) => str(r.jinbutsuId) === pk)
      .sort((a, b) => (optNum(a.startYear) ?? 9999) - (optNum(b.startYear) ?? 9999) || str(a.shozokuId).localeCompare(str(b.shozokuId)));
    const outgoingFactoids = factoidRows
      .filter((r) => str(r.fromJinbutsuId) === pk)
      .sort((a, b) => (optNum(a.claimYear) ?? 9999) - (optNum(b.claimYear) ?? 9999) || str(a.factoidId).localeCompare(str(b.factoidId)));
    const incomingFactoids = factoidRows
      .filter((r) => str(r.toJinbutsuId) === pk)
      .sort((a, b) => (optNum(a.claimYear) ?? 9999) - (optNum(b.claimYear) ?? 9999) || str(a.factoidId).localeCompare(str(b.factoidId)));
    const allFactoids = [
      ...outgoingFactoids.map((f) => ({ f, direction: 'outgoing' as const })),
      ...incomingFactoids.filter((f) => str(f.fromJinbutsuId) !== pk).map((f) => ({ f, direction: 'incoming' as const })),
    ];
    const sources = shuttenRows
      .filter((r) => str(r.jinbutsuId) === pk)
      .sort((a, b) => (optNum(a.year) ?? 9999) - (optNum(b.year) ?? 9999) || str(a.shuttenId).localeCompare(str(b.shuttenId)));

    const props: { name: string; value: string }[] = [{ name: 'jinbutsuId', value: pk }];
    addPropIfPresent(props, 'nameEn', row.nameEn);
    addPropIfPresent(props, 'nameJa', row.nameJa);
    addPropIfPresent(props, 'primaryRole', row.primaryRole);
    addPropIfPresent(props, 'secondaryRoles', row.secondaryRoles);
    addPropIfPresent(props, 'primaryBunyaId', row.primaryBunyaId);
    addPropIfPresent(props, 'activeEra', row.activeEra);
    addPropIfPresent(props, 'birthYear', row.birthYear);
    addPropIfPresent(props, 'countryIso2', row.countryIso2);
    addPropIfPresent(props, 'wikidataQid', row.wikidataQid);
    addPropIfPresent(props, 'lineageShisoukaId', row.lineageShisoukaId);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'evidenceLimit', row.evidenceLimit);
    props.push({ name: 'affiliationCount', value: String(affiliations.length) });
    props.push({ name: 'factoidCount', value: String(allFactoids.length) });
    props.push({ name: 'sourceCount', value: String(sources.length) });

    const affiliationItems: WikiCardSectionItem[] = affiliations.map((aff) => {
      const soshikiId = str(aff.soshikiId);
      const roleKind = str(aff.roleKind) || 'affiliated';
      const span = formatYearSpan(aff.startYear, aff.endYear);
      const metaParts = [span, str(aff.evidenceStatus)].filter(Boolean);
      const detailParts = [`${roleKind} at ${orgTitle(soshikiId)}`];
      const ni = str(aff.nonInference);
      if (ni) detailParts.push(`Non-inference: ${ni}`);
      return {
        label: orgTitle(soshikiId),
        detail: detailParts.join(' — '),
        meta: metaParts.join(' | '),
        href: soshikiId ? wikiHref('jinbutsu-chishiki', 'Soshiki', soshikiId) : undefined,
        sourceUrl: safeExternalUrl(aff.sourceUrl),
      };
    });

    type TimelineEntry = { year: number; item: WikiCardSectionItem };
    const timelineEntries: TimelineEntry[] = [];
    const birthYear = optNum(row.birthYear);
    if (birthYear !== null) {
      timelineEntries.push({
        year: birthYear,
        item: { label: String(birthYear), detail: `Birth year recorded for ${title}`, meta: 'birthYear' },
      });
    }
    for (const aff of affiliations) {
      const soshikiId = str(aff.soshikiId);
      const startYear = optNum(aff.startYear);
      const endYear = optNum(aff.endYear);
      if (startYear !== null) {
        timelineEntries.push({
          year: startYear,
          item: {
            label: String(startYear),
            detail: `Affiliation start (${str(aff.roleKind)}): ${orgTitle(soshikiId)}`,
            meta: `startYear | ${str(aff.evidenceStatus)}`,
            href: soshikiId ? wikiHref('jinbutsu-chishiki', 'Soshiki', soshikiId) : undefined,
            sourceUrl: safeExternalUrl(aff.sourceUrl),
          },
        });
      }
      if (endYear !== null) {
        timelineEntries.push({
          year: endYear,
          item: {
            label: String(endYear),
            detail: `Affiliation end (${str(aff.roleKind)}): ${orgTitle(soshikiId)}`,
            meta: `endYear | ${str(aff.evidenceStatus)}`,
            href: soshikiId ? wikiHref('jinbutsu-chishiki', 'Soshiki', soshikiId) : undefined,
            sourceUrl: safeExternalUrl(aff.sourceUrl),
          },
        });
      }
    }
    for (const { f, direction } of allFactoids) {
      const claimYear = optNum(f.claimYear);
      if (claimYear === null) continue;
      const otherId = direction === 'outgoing' ? str(f.toJinbutsuId) : str(f.fromJinbutsuId);
      const lineageId = str(f.lineageShisoukaId);
      const targetLabel = otherId ? figureTitle(otherId) : lineageId ? thinkerTitle(lineageId) : str(f.targetTitle);
      const href = otherId
        ? wikiHref('jinbutsu-chishiki', 'Jinbutsu', otherId)
        : lineageId
          ? wikiHref('intellectual-lineage', 'Shisouka', lineageId)
          : wikiHref('jinbutsu-chishiki', 'EikyoFactoid', str(f.factoidId));
      timelineEntries.push({
        year: claimYear,
        item: {
          label: String(claimYear),
          detail: `${direction === 'outgoing' ? 'Outgoing' : 'Incoming'} factoid (${str(f.relationKind)}): ${targetLabel}`,
          meta: `claimYear | ${str(f.evidenceStatus)}`,
          href,
          sourceUrl: safeExternalUrl(f.sourceUrl),
        },
      });
    }
    timelineEntries.sort((a, b) => a.year - b.year || a.item.detail.localeCompare(b.item.detail));

    const factoidItems: WikiCardSectionItem[] = allFactoids.map(({ f, direction }) => {
      const factoidId = str(f.factoidId);
      const relationKind = str(f.relationKind) || 'related-to';
      const toId = str(f.toJinbutsuId);
      const fromId = str(f.fromJinbutsuId);
      const lineageId = str(f.lineageShisoukaId);
      const otherJinbutsu = direction === 'outgoing' ? toId : fromId;
      const targetLabel = otherJinbutsu
        ? figureTitle(otherJinbutsu)
        : lineageId
          ? thinkerTitle(lineageId)
          : str(f.targetTitle) || factoidId;
      const href = otherJinbutsu
        ? wikiHref('jinbutsu-chishiki', 'Jinbutsu', otherJinbutsu)
        : lineageId
          ? wikiHref('intellectual-lineage', 'Shisouka', lineageId)
          : wikiHref('jinbutsu-chishiki', 'EikyoFactoid', factoidId);
      const claimSource = str(f.claimSourceTitle);
      const year = optNum(f.claimYear);
      const metaParts = [direction, year !== null ? String(year) : 'undated', str(f.evidenceStatus)].filter(Boolean);
      const detailParts = [relationKind, claimSource ? `Source: ${claimSource}` : '', str(f.nonInference) ? `Non-inference: ${str(f.nonInference)}` : ''].filter(Boolean);
      return {
        label: `${relationKind}: ${targetLabel}`,
        detail: detailParts.join(' — '),
        meta: metaParts.join(' | '),
        href,
        sourceUrl: safeExternalUrl(f.sourceUrl),
      };
    });

    const crosswalkIds = new Set<string>();
    const directLineage = str(row.lineageShisoukaId);
    if (directLineage) crosswalkIds.add(directLineage);
    for (const f of outgoingFactoids) {
      const lid = str(f.lineageShisoukaId);
      if (lid) crosswalkIds.add(lid);
    }
    const crosswalkItems: WikiCardSectionItem[] = [...crosswalkIds].sort().map((shisoukaId) => {
      const isDirect = shisoukaId === directLineage;
      const viaFactoids = outgoingFactoids.filter((f) => str(f.lineageShisoukaId) === shisoukaId).map((f) => str(f.factoidId));
      const detailParts = [
        isDirect ? 'Direct Jinbutsu.lineageShisoukaId crosswalk (AWAI-4704)' : '',
        viaFactoids.length ? `Via EikyoFactoid: ${viaFactoids.join(', ')}` : '',
      ].filter(Boolean);
      return {
        label: thinkerTitle(shisoukaId),
        detail: detailParts.join(' — '),
        meta: 'intellectual-lineage / Shisouka',
        href: wikiHref('intellectual-lineage', 'Shisouka', shisoukaId),
      };
    });

    const sourceItems: WikiCardSectionItem[] = sources.map((s) => {
      const shuttenId = str(s.shuttenId);
      const year = optNum(s.year);
      const metaParts = [str(s.sourceKind), year !== null ? String(year) : 'undated', str(s.checkedStatus)].filter(Boolean);
      return {
        label: str(s.title) || shuttenId,
        detail: `Primary source (${shuttenId})`,
        meta: metaParts.join(' | '),
        href: wikiHref('jinbutsu-chishiki', 'JinbutsuShutten', shuttenId),
        sourceUrl: safeExternalUrl(s.sourceUrl),
      };
    });

    const evidenceItems: WikiCardSectionItem[] = [];
    const evLimit = str(row.evidenceLimit);
    if (evLimit) evidenceItems.push({ label: 'evidenceLimit', detail: evLimit, meta: str(row.evidenceStatus) || 'unverified' });
    evidenceItems.push({ label: 'Guardrails', detail: GUARDRAIL_NOTE, meta: 'AWAI-4546 / ADR-0022' });

    const outboundLinks: WikiLink[] = [];
    const primaryBunyaId = str(row.primaryBunyaId);
    if (primaryBunyaId) {
      outboundLinks.push(makeLink('jinbutsu-bunya', 'primary-domain', 'jinbutsu-chishiki', 'JinbutsuBunya', primaryBunyaId, bunyaTitle(primaryBunyaId), 'observed', false));
    }
    for (const aff of affiliations) {
      const soshikiId = str(aff.soshikiId);
      if (soshikiId) {
        outboundLinks.push(makeLink('shozoku-soshiki', str(aff.roleKind) || 'affiliated', 'jinbutsu-chishiki', 'Soshiki', soshikiId, orgTitle(soshikiId), mapEvidenceStatus(aff.evidenceStatus), false));
      }
    }
    for (const f of outgoingFactoids) {
      const toId = str(f.toJinbutsuId);
      const lid = str(f.lineageShisoukaId);
      const ev = mapEvidenceStatus(f.evidenceStatus);
      if (toId) {
        outboundLinks.push(makeLink('factoid-to-jinbutsu', str(f.relationKind) || 'related-to', 'jinbutsu-chishiki', 'Jinbutsu', toId, figureTitle(toId), ev, false));
      }
      if (lid) {
        outboundLinks.push(makeLink('factoid-crosswalks-shisouka', str(f.relationKind) || 'crosswalks-to', 'intellectual-lineage', 'Shisouka', lid, thinkerTitle(lid), ev, true));
      }
    }
    if (directLineage) {
      outboundLinks.push(makeLink('jinbutsu-crosswalks-shisouka', 'crosswalks-to', 'intellectual-lineage', 'Shisouka', directLineage, thinkerTitle(directLineage), 'observed', true));
    }

    const inboundLinks: WikiLink[] = [];
    for (const f of incomingFactoids) {
      const fromId = str(f.fromJinbutsuId);
      if (fromId) {
        inboundLinks.push(makeLink('factoid-from-jinbutsu', str(f.relationKind) || 'related-to', 'jinbutsu-chishiki', 'Jinbutsu', fromId, figureTitle(fromId), mapEvidenceStatus(f.evidenceStatus), false));
      }
    }
    for (const s of sources) {
      const shuttenId = str(s.shuttenId);
      if (shuttenId) {
        inboundLinks.push(makeLink('shutten-jinbutsu', 'primary-source-of', 'jinbutsu-chishiki', 'JinbutsuShutten', shuttenId, str(s.title) || shuttenId, mapEvidenceStatus(s.checkedStatus), false));
      }
    }

    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'Jinbutsu',
        pk,
        pkColumn: 'jinbutsuId',
        title,
        summary,
        status: mapEvidenceStatus(row.evidenceStatus),
        properties: props,
        outboundLinks,
        inboundLinks,
        sections: [
          { id: 'affiliations', heading: 'Affiliations (ShozokuKankei)', items: affiliationItems },
          { id: 'timeline', heading: 'Timeline', items: timelineEntries.map((t) => t.item) },
          { id: 'factoids', heading: 'Influence & Relation Factoids (EikyoFactoid)', items: factoidItems },
          { id: 'crosswalk', heading: 'Intellectual Lineage Crosswalk (AWAI-4704)', items: crosswalkItems },
          { id: 'sources', heading: 'Primary Sources (JinbutsuShutten)', items: sourceItems },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: evidenceItems },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'Soshiki') {
    const row = soshikiById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/Soshiki/${pk}` };
    const title = bilingualTitle(row.nameEn, row.nameJa, pk);
    const affs = shozokuRows.filter((r) => str(r.soshikiId) === pk).sort((a, b) => (optNum(a.startYear) ?? 9999) - (optNum(b.startYear) ?? 9999) || str(a.shozokuId).localeCompare(str(b.shozokuId)));
    const props: { name: string; value: string }[] = [{ name: 'soshikiId', value: pk }];
    addPropIfPresent(props, 'nameEn', row.nameEn);
    addPropIfPresent(props, 'nameJa', row.nameJa);
    addPropIfPresent(props, 'orgKind', row.orgKind);
    addPropIfPresent(props, 'countryIso2', row.countryIso2);
    addPropIfPresent(props, 'foundedYear', row.foundedYear);
    addPropIfPresent(props, 'officialUrl', safeExternalUrl(row.officialUrl));
    addPropIfPresent(props, 'wikidataQid', row.wikidataQid);
    props.push({ name: 'affiliationCount', value: String(affs.length) });
    const inboundLinks = affs
      .map((a) => {
        const jid = str(a.jinbutsuId);
        return jid ? makeLink('shozoku-jinbutsu', str(a.roleKind) || 'affiliated', 'jinbutsu-chishiki', 'Jinbutsu', jid, figureTitle(jid), mapEvidenceStatus(a.evidenceStatus), false) : null;
      })
      .filter((x): x is WikiLink => x !== null);
    const items: WikiCardSectionItem[] = affs.map((a) => {
      const jid = str(a.jinbutsuId);
      return {
        label: figureTitle(jid),
        detail: `${str(a.roleKind) || 'affiliated'}${str(a.nonInference) ? ' — Non-inference: ' + str(a.nonInference) : ''}`,
        meta: [formatYearSpan(a.startYear, a.endYear), str(a.evidenceStatus)].filter(Boolean).join(' | '),
        href: jid ? wikiHref('jinbutsu-chishiki', 'Jinbutsu', jid) : undefined,
        sourceUrl: safeExternalUrl(a.sourceUrl),
      };
    });
    const officialUrl = safeExternalUrl(row.officialUrl);
    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'Soshiki',
        pk,
        pkColumn: 'soshikiId',
        title,
        summary: str(row.summary) || `${title} (${str(row.orgKind) || 'organization'})`,
        status: 'observed',
        properties: props,
        outboundLinks: [],
        inboundLinks,
        sections: [
          { id: 'affiliations', heading: 'Affiliated Figures (ShozokuKankei)', items },
          ...(officialUrl ? [{ id: 'official', heading: 'Official Link', items: [{ label: title, detail: 'Official URL recorded in snapshot', sourceUrl: officialUrl }] }] : []),
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'Guardrails', detail: GUARDRAIL_NOTE, meta: 'AWAI-4546 / ADR-0022' }] },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'JinbutsuBunya') {
    const row = bunyaById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/JinbutsuBunya/${pk}` };
    const title = bilingualTitle(row.nameEn, row.nameJa, pk);
    const parentId = str(row.parentBunyaId);
    const children = bunyaRows.filter((r) => str(r.parentBunyaId) === pk);
    const members = jinbutsuRows.filter((r) => str(r.primaryBunyaId) === pk).sort((a, b) => str(a.jinbutsuId).localeCompare(str(b.jinbutsuId)));
    const props: { name: string; value: string }[] = [{ name: 'bunyaId', value: pk }];
    addPropIfPresent(props, 'nameEn', row.nameEn);
    addPropIfPresent(props, 'nameJa', row.nameJa);
    addPropIfPresent(props, 'parentBunyaId', row.parentBunyaId);
    props.push({ name: 'memberCount', value: String(members.length) });
    const outboundLinks = parentId
      ? [makeLink('bunya-parent', 'parent-domain', 'jinbutsu-chishiki', 'JinbutsuBunya', parentId, bunyaTitle(parentId), 'observed', false)]
      : [];
    const inboundLinks: WikiLink[] = [
      ...children.map((c) => makeLink('bunya-parent', 'child-domain', 'jinbutsu-chishiki', 'JinbutsuBunya', str(c.bunyaId), bilingualTitle(c.nameEn, c.nameJa, str(c.bunyaId)), 'observed', false)),
      ...members.map((m) => makeLink('jinbutsu-bunya', 'primary-domain', 'jinbutsu-chishiki', 'Jinbutsu', str(m.jinbutsuId), bilingualTitle(m.nameEn, m.nameJa, str(m.jinbutsuId)), mapEvidenceStatus(m.evidenceStatus), false)),
    ];
    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'JinbutsuBunya',
        pk,
        pkColumn: 'bunyaId',
        title,
        summary: str(row.summary) || title,
        status: 'observed',
        properties: props,
        outboundLinks,
        inboundLinks,
        sections: [
          {
            id: 'members',
            heading: 'Public Figures in Domain (Jinbutsu)',
            items: members.map((m) => ({
              label: bilingualTitle(m.nameEn, m.nameJa, str(m.jinbutsuId)),
              detail: str(m.primaryRole) || str(m.publicSummary),
              meta: str(m.evidenceStatus),
              href: wikiHref('jinbutsu-chishiki', 'Jinbutsu', str(m.jinbutsuId)),
            })),
          },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'Guardrails', detail: GUARDRAIL_NOTE }] },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'ShozokuKankei') {
    const row = shozokuRows.find((r) => str(r.shozokuId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/ShozokuKankei/${pk}` };
    const jid = str(row.jinbutsuId);
    const sid = str(row.soshikiId);
    const roleKind = str(row.roleKind) || 'affiliated';
    const title = `${figureTitle(jid)} — ${roleKind} — ${orgTitle(sid)}`;
    const props: { name: string; value: string }[] = [{ name: 'shozokuId', value: pk }];
    addPropIfPresent(props, 'jinbutsuId', row.jinbutsuId);
    addPropIfPresent(props, 'soshikiId', row.soshikiId);
    addPropIfPresent(props, 'roleKind', row.roleKind);
    addPropIfPresent(props, 'startYear', row.startYear);
    addPropIfPresent(props, 'endYear', row.endYear);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'nonInference', row.nonInference);
    addPropIfPresent(props, 'sourceUrl', safeExternalUrl(row.sourceUrl));
    const ev = mapEvidenceStatus(row.evidenceStatus);
    const outboundLinks: WikiLink[] = [];
    if (jid) outboundLinks.push(makeLink('shozoku-jinbutsu', 'affiliation-figure', 'jinbutsu-chishiki', 'Jinbutsu', jid, figureTitle(jid), ev, false));
    if (sid) outboundLinks.push(makeLink('shozoku-soshiki', 'affiliation-organization', 'jinbutsu-chishiki', 'Soshiki', sid, orgTitle(sid), ev, false));
    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'ShozokuKankei',
        pk,
        pkColumn: 'shozokuId',
        title,
        summary: str(row.nonInference) || `Affiliation factoid (${formatYearSpan(row.startYear, row.endYear)}).`,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: [{ id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'nonInference', detail: str(row.nonInference) || GUARDRAIL_NOTE, sourceUrl: safeExternalUrl(row.sourceUrl) }] }],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'EikyoFactoid') {
    const row = factoidRows.find((r) => str(r.factoidId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/EikyoFactoid/${pk}` };
    const fromId = str(row.fromJinbutsuId);
    const toId = str(row.toJinbutsuId);
    const lid = str(row.lineageShisoukaId);
    const rel = str(row.relationKind) || 'related-to';
    const targetLabel = toId ? figureTitle(toId) : lid ? thinkerTitle(lid) : str(row.targetTitle) || pk;
    const title = `${figureTitle(fromId)} — ${rel} — ${targetLabel}`;
    const props: { name: string; value: string }[] = [{ name: 'factoidId', value: pk }];
    addPropIfPresent(props, 'fromJinbutsuId', row.fromJinbutsuId);
    addPropIfPresent(props, 'toJinbutsuId', row.toJinbutsuId);
    addPropIfPresent(props, 'lineageShisoukaId', row.lineageShisoukaId);
    addPropIfPresent(props, 'relationKind', row.relationKind);
    addPropIfPresent(props, 'targetKind', row.targetKind);
    addPropIfPresent(props, 'targetTitle', row.targetTitle);
    addPropIfPresent(props, 'claimYear', row.claimYear);
    addPropIfPresent(props, 'claimSourceTitle', row.claimSourceTitle);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'nonInference', row.nonInference);
    addPropIfPresent(props, 'sourceUrl', safeExternalUrl(row.sourceUrl));
    const ev = mapEvidenceStatus(row.evidenceStatus);
    const outboundLinks: WikiLink[] = [];
    if (fromId) outboundLinks.push(makeLink('factoid-from-jinbutsu', 'from-figure', 'jinbutsu-chishiki', 'Jinbutsu', fromId, figureTitle(fromId), ev, false));
    if (toId) outboundLinks.push(makeLink('factoid-to-jinbutsu', 'to-figure', 'jinbutsu-chishiki', 'Jinbutsu', toId, figureTitle(toId), ev, false));
    if (lid) outboundLinks.push(makeLink('factoid-crosswalks-shisouka', 'crosswalks-to', 'intellectual-lineage', 'Shisouka', lid, thinkerTitle(lid), ev, true));
    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'EikyoFactoid',
        pk,
        pkColumn: 'factoidId',
        title,
        summary: str(row.claimSourceTitle) || str(row.nonInference) || title,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: [{ id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'nonInference', detail: str(row.nonInference) || GUARDRAIL_NOTE, sourceUrl: safeExternalUrl(row.sourceUrl) }] }],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'JinbutsuShutten') {
    const row = shuttenRows.find((r) => str(r.shuttenId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/JinbutsuShutten/${pk}` };
    const jid = str(row.jinbutsuId);
    const title = str(row.title) || pk;
    const props: { name: string; value: string }[] = [{ name: 'shuttenId', value: pk }];
    addPropIfPresent(props, 'jinbutsuId', row.jinbutsuId);
    addPropIfPresent(props, 'title', row.title);
    addPropIfPresent(props, 'sourceKind', row.sourceKind);
    addPropIfPresent(props, 'year', row.year);
    addPropIfPresent(props, 'checkedStatus', row.checkedStatus);
    addPropIfPresent(props, 'sourceUrl', safeExternalUrl(row.sourceUrl));
    const ev = mapEvidenceStatus(row.checkedStatus);
    const outboundLinks = jid ? [makeLink('shutten-jinbutsu', 'primary-source-of', 'jinbutsu-chishiki', 'Jinbutsu', jid, figureTitle(jid), ev, false)] : [];
    const safeUrl = safeExternalUrl(row.sourceUrl);
    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'JinbutsuShutten',
        pk,
        pkColumn: 'shuttenId',
        title,
        summary: `Primary source (${str(row.sourceKind) || 'source'}, ${str(row.year) || 'undated'}) for ${figureTitle(jid)}.`,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: safeUrl ? [{ id: 'source', heading: 'External Reference', items: [{ label: title, detail: str(row.checkedStatus) || 'checked', sourceUrl: safeUrl }] }] : [],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'KenkyuKonkyo') {
    const row = kenkyuRows.find((r) => str(r.kenkyuId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for jinbutsu-chishiki/KenkyuKonkyo/${pk}` };
    const title = str(row.title) || pk;
    const props: { name: string; value: string }[] = [{ name: 'kenkyuId', value: pk }];
    addPropIfPresent(props, 'title', row.title);
    addPropIfPresent(props, 'authors', row.authors);
    addPropIfPresent(props, 'venue', row.venue);
    addPropIfPresent(props, 'year', row.year);
    addPropIfPresent(props, 'domain', row.domain);
    addPropIfPresent(props, 'keyFinding', row.keyFinding);
    addPropIfPresent(props, 'designImplicationForAwai', row.designImplicationForAwai);
    addPropIfPresent(props, 'url', safeExternalUrl(row.url));
    const safeUrl = safeExternalUrl(row.url);
    return {
      ok: true,
      card: buildCard({
        domain: 'jinbutsu-chishiki',
        objectType: 'KenkyuKonkyo',
        pk,
        pkColumn: 'kenkyuId',
        title,
        summary: str(row.keyFinding) || title,
        status: 'observed',
        properties: props,
        outboundLinks: [],
        inboundLinks: [],
        sections: [
          {
            id: 'findings',
            heading: 'Research Foundation Findings',
            items: [
              { label: 'keyFinding', detail: str(row.keyFinding) || title, meta: [str(row.venue), str(row.year)].filter(Boolean).join(' | '), sourceUrl: safeUrl },
              ...(str(row.designImplicationForAwai) ? [{ label: 'designImplicationForAwai', detail: str(row.designImplicationForAwai) }] : []),
            ],
          },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'Guardrails', detail: GUARDRAIL_NOTE }] },
        ],
        basisCidOverride,
      }),
    };
  }

  return { ok: false, status: 404, error: 'unknown-object-type', detail: `unknown objectType for domain jinbutsu-chishiki: ${objectType}` };
}

function resolveLineageDomain(
  objectType: string,
  pk: string,
  snapshots: KotobaWikiSnapshots,
  basisCidOverride?: string | null,
): WikiResolveResult {
  const il = snapshots.lineage;
  if (!il) {
    return { ok: false, status: 404, error: 'unknown-object', detail: `snapshot unavailable for intellectual-lineage/${objectType}/${pk}` };
  }
  const jc = snapshots.jinbutsu;
  const keifuRows = getTableRows(il, 'ShisouKeifu');
  const shisoukaRows = getTableRows(il, 'Shisouka');
  const gainenRows = getTableRows(il, 'ShisouGainen');
  const shuttenRows = getTableRows(il, 'ShisouShutten');
  const seikabutsuRows = getTableRows(il, 'AwaiSeikabutsu');
  const skankeiRows = getTableRows(il, 'ShisoukaKankei');
  const eikyoRows = getTableRows(il, 'EikyoKankei');
  const jinbutsuRows = getTableRows(jc, 'Jinbutsu');
  const factoidRows = getTableRows(jc, 'EikyoFactoid');

  const keifuById = indexByKey(keifuRows, 'keifuId');
  const shisoukaById = indexByKey(shisoukaRows, 'shisoukaId');
  const gainenById = indexByKey(gainenRows, 'gainenId');
  const seikabutsuById = indexByKey(seikabutsuRows, 'seikabutsuId');
  const jinbutsuById = indexByKey(jinbutsuRows, 'jinbutsuId');

  const keifuTitle = (id: string) => {
    const r = keifuById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };
  const thinkerTitle = (id: string) => {
    const r = shisoukaById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };
  const gainenTitle = (id: string) => {
    const r = gainenById.get(id);
    return r ? bilingualTitle(r.titleEn, r.titleJa, id) : id;
  };
  const artifactTitle = (id: string) => {
    const r = seikabutsuById.get(id);
    return r ? str(r.title) || id : id;
  };
  const figureTitle = (id: string) => {
    const r = jinbutsuById.get(id);
    return r ? bilingualTitle(r.nameEn, r.nameJa, id) : id;
  };

  if (objectType === 'Shisouka') {
    const row = shisoukaById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/Shisouka/${pk}` };
    const title = bilingualTitle(row.nameEn, row.nameJa, pk);
    const summary = str(row.coreContribution) || title;
    const primaryKeifuId = str(row.primaryKeifuId);
    const concepts = gainenRows
      .filter((r) => str(r.shisoukaId) === pk)
      .sort((a, b) => (optNum(a.yearIntroduced) ?? 9999) - (optNum(b.yearIntroduced) ?? 9999) || str(a.gainenId).localeCompare(str(b.gainenId)));
    const sources = shuttenRows
      .filter((r) => str(r.shisoukaId) === pk)
      .sort((a, b) => (optNum(a.year) ?? 9999) - (optNum(b.year) ?? 9999) || str(a.shuttenId).localeCompare(str(b.shuttenId)));
    const inboundEdges = skankeiRows
      .filter((r) => str(r.toShisoukaId) === pk)
      .sort((a, b) => str(a.fromShisoukaId).localeCompare(str(b.fromShisoukaId)) || str(a.skankeiId).localeCompare(str(b.skankeiId)));
    const outboundEdges = skankeiRows
      .filter((r) => str(r.fromShisoukaId) === pk)
      .sort((a, b) => str(a.toShisoukaId).localeCompare(str(b.toShisoukaId)) || str(a.skankeiId).localeCompare(str(b.skankeiId)));
    const artifactEdges = eikyoRows
      .filter((r) => str(r.shisoukaId) === pk)
      .sort((a, b) => str(a.seikabutsuId).localeCompare(str(b.seikabutsuId)) || str(a.kankeiId).localeCompare(str(b.kankeiId)));
    const crosswalkJinbutsu = jinbutsuRows.filter((r) => str(r.lineageShisoukaId) === pk).sort((a, b) => str(a.jinbutsuId).localeCompare(str(b.jinbutsuId)));
    const crosswalkFactoids = factoidRows.filter((r) => str(r.lineageShisoukaId) === pk).sort((a, b) => str(a.factoidId).localeCompare(str(b.factoidId)));

    const props: { name: string; value: string }[] = [{ name: 'shisoukaId', value: pk }];
    addPropIfPresent(props, 'nameEn', row.nameEn);
    addPropIfPresent(props, 'nameJa', row.nameJa);
    addPropIfPresent(props, 'birthYear', row.birthYear);
    addPropIfPresent(props, 'deathYear', row.deathYear);
    addPropIfPresent(props, 'primaryKeifuId', row.primaryKeifuId);
    addPropIfPresent(props, 'isCoreFive', row.isCoreFive);
    addPropIfPresent(props, 'repoMentionCount', row.repoMentionCount);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'evidenceLimit', row.evidenceLimit);
    props.push({ name: 'conceptCount', value: String(concepts.length) });
    props.push({ name: 'sourceCount', value: String(sources.length) });
    props.push({ name: 'inboundThinkerEdgeCount', value: String(inboundEdges.length) });
    props.push({ name: 'outboundThinkerEdgeCount', value: String(outboundEdges.length) });
    props.push({ name: 'artifactEdgeCount', value: String(artifactEdges.length) });

    const traditionItems: WikiCardSectionItem[] = [];
    if (primaryKeifuId) {
      const k = keifuById.get(primaryKeifuId);
      traditionItems.push({
        label: keifuTitle(primaryKeifuId),
        detail: str(k?.summary) || primaryKeifuId,
        meta: str(k?.era) || 'primary tradition',
        href: wikiHref('intellectual-lineage', 'ShisouKeifu', primaryKeifuId),
      });
      const parentId = str(k?.parentKeifuId);
      if (parentId) {
        const parent = keifuById.get(parentId);
        traditionItems.push({
          label: `Parent: ${keifuTitle(parentId)}`,
          detail: str(parent?.summary) || parentId,
          meta: str(parent?.era) || 'parent tradition',
          href: wikiHref('intellectual-lineage', 'ShisouKeifu', parentId),
        });
      }
    }

    const conceptItems: WikiCardSectionItem[] = concepts.map((c) => {
      const gainenId = str(c.gainenId);
      const detailParts = [str(c.definition), str(c.nonInference) ? `Non-inference: ${str(c.nonInference)}` : ''].filter(Boolean);
      const metaParts = [str(c.yearIntroduced), str(c.category), str(c.evidenceStatus)].filter(Boolean);
      return {
        label: bilingualTitle(c.titleEn, c.titleJa, gainenId),
        detail: detailParts.join(' — '),
        meta: metaParts.join(' | '),
        href: wikiHref('intellectual-lineage', 'ShisouGainen', gainenId),
      };
    });

    const sourceItems: WikiCardSectionItem[] = sources.map((s) => {
      const shuttenId = str(s.shuttenId);
      const metaParts = [str(s.publication), str(s.year), str(s.sourceKind), str(s.checkedStatus)].filter(Boolean);
      return {
        label: str(s.title) || shuttenId,
        detail: `Primary bibliographic source (${shuttenId})`,
        meta: metaParts.join(' | '),
        href: wikiHref('intellectual-lineage', 'ShisouShutten', shuttenId),
        sourceUrl: safeExternalUrl(s.sourceUrl),
      };
    });

    const influencedByItems: WikiCardSectionItem[] = inboundEdges.map((e) => {
      const fromId = str(e.fromShisoukaId);
      const metaParts = [str(e.relationKind), optNum(e.yearGap) !== null ? `yearGap=${optNum(e.yearGap)}` : '', str(e.evidenceStatus)].filter(Boolean);
      const detailParts = [str(e.summary), str(e.evidenceRef) ? `Evidence: ${str(e.evidenceRef)}` : ''].filter(Boolean);
      return {
        label: thinkerTitle(fromId),
        detail: detailParts.join(' — '),
        meta: metaParts.join(' | '),
        href: fromId ? wikiHref('intellectual-lineage', 'Shisouka', fromId) : undefined,
      };
    });

    const influencedItems: WikiCardSectionItem[] = outboundEdges.map((e) => {
      const toId = str(e.toShisoukaId);
      const metaParts = [str(e.relationKind), optNum(e.yearGap) !== null ? `yearGap=${optNum(e.yearGap)}` : '', str(e.evidenceStatus)].filter(Boolean);
      const detailParts = [str(e.summary), str(e.evidenceRef) ? `Evidence: ${str(e.evidenceRef)}` : ''].filter(Boolean);
      return {
        label: thinkerTitle(toId),
        detail: detailParts.join(' — '),
        meta: metaParts.join(' | '),
        href: toId ? wikiHref('intellectual-lineage', 'Shisouka', toId) : undefined,
      };
    });

    const artifactItems: WikiCardSectionItem[] = artifactEdges.map((ek) => {
      const sid = str(ek.seikabutsuId);
      const gid = str(ek.gainenId);
      const art = seikabutsuById.get(sid);
      const metaParts = [str(ek.relationKind), str(art?.layer), str(art?.linearId), str(ek.evidenceStatus)].filter(Boolean);
      const loc = [str(art?.repo), str(art?.path)].filter(Boolean).join(':');
      const detailParts = [
        loc ? `${loc}${str(art?.pinnedRef) ? '@' + str(art?.pinnedRef).slice(0, 12) : ''}` : '',
        gid ? `Concept: ${gainenTitle(gid)}` : '',
        str(ek.rationale),
        str(ek.nonInference) ? `Non-inference: ${str(ek.nonInference)}` : '',
      ].filter(Boolean);
      return {
        label: artifactTitle(sid),
        detail: detailParts.join(' — '),
        meta: metaParts.join(' | '),
        href: sid ? wikiHref('intellectual-lineage', 'AwaiSeikabutsu', sid) : undefined,
      };
    });

    const crosswalkItems: WikiCardSectionItem[] = [
      ...crosswalkJinbutsu.map((j) => ({
        label: bilingualTitle(j.nameEn, j.nameJa, str(j.jinbutsuId)),
        detail: `Direct Jinbutsu.lineageShisoukaId crosswalk (AWAI-4704)${str(j.primaryRole) ? ' — ' + str(j.primaryRole) : ''}`,
        meta: str(j.evidenceStatus) || 'jinbutsu-chishiki',
        href: wikiHref('jinbutsu-chishiki', 'Jinbutsu', str(j.jinbutsuId)),
      })),
      ...crosswalkFactoids.map((f) => {
        const fromId = str(f.fromJinbutsuId);
        return {
          label: `${figureTitle(fromId)} (${str(f.relationKind) || 'crosswalks-to'})`,
          detail: `Via EikyoFactoid ${str(f.factoidId)}${str(f.claimSourceTitle) ? ' — ' + str(f.claimSourceTitle) : ''}`,
          meta: [str(f.claimYear), str(f.evidenceStatus)].filter(Boolean).join(' | '),
          href: fromId ? wikiHref('jinbutsu-chishiki', 'Jinbutsu', fromId) : wikiHref('jinbutsu-chishiki', 'EikyoFactoid', str(f.factoidId)),
          sourceUrl: safeExternalUrl(f.sourceUrl),
        };
      }),
    ];

    const evidenceItems: WikiCardSectionItem[] = [];
    const evLimit = str(row.evidenceLimit);
    if (evLimit) evidenceItems.push({ label: 'evidenceLimit', detail: evLimit, meta: str(row.evidenceStatus) || 'unverified' });
    evidenceItems.push({ label: 'Guardrails', detail: GUARDRAIL_NOTE, meta: 'AWAI-4704 / AWAI-4546' });

    const outboundLinks: WikiLink[] = [];
    if (primaryKeifuId) {
      outboundLinks.push(makeLink('shisouka-keifu', 'primary-tradition', 'intellectual-lineage', 'ShisouKeifu', primaryKeifuId, keifuTitle(primaryKeifuId), 'observed', false));
    }
    for (const e of outboundEdges) {
      const toId = str(e.toShisoukaId);
      if (toId) {
        outboundLinks.push(makeLink('shisouka-influences', str(e.relationKind) || 'influences', 'intellectual-lineage', 'Shisouka', toId, thinkerTitle(toId), mapEvidenceStatus(e.evidenceStatus), false));
      }
    }
    for (const c of concepts) {
      const gid = str(c.gainenId);
      if (gid) {
        outboundLinks.push(makeLink('gainen-shisouka', 'authored-concept', 'intellectual-lineage', 'ShisouGainen', gid, bilingualTitle(c.titleEn, c.titleJa, gid), mapEvidenceStatus(c.evidenceStatus), false));
      }
    }
    for (const ek of artifactEdges) {
      const sid = str(ek.seikabutsuId);
      if (sid) {
        outboundLinks.push(makeLink('eikyo-seikabutsu', str(ek.relationKind) || 'targets-artifact', 'intellectual-lineage', 'AwaiSeikabutsu', sid, artifactTitle(sid), mapEvidenceStatus(ek.evidenceStatus), false));
      }
    }

    const inboundLinks: WikiLink[] = [];
    for (const e of inboundEdges) {
      const fromId = str(e.fromShisoukaId);
      if (fromId) {
        inboundLinks.push(makeLink('shisouka-influences', str(e.relationKind) || 'influences', 'intellectual-lineage', 'Shisouka', fromId, thinkerTitle(fromId), mapEvidenceStatus(e.evidenceStatus), false));
      }
    }
    for (const s of sources) {
      const shuttenId = str(s.shuttenId);
      if (shuttenId) {
        inboundLinks.push(makeLink('shutten-shisouka', 'primary-source-of', 'intellectual-lineage', 'ShisouShutten', shuttenId, str(s.title) || shuttenId, mapEvidenceStatus(s.checkedStatus), false));
      }
    }
    for (const j of crosswalkJinbutsu) {
      const jid = str(j.jinbutsuId);
      if (jid) {
        inboundLinks.push(makeLink('jinbutsu-crosswalks-shisouka', 'crosswalks-to', 'jinbutsu-chishiki', 'Jinbutsu', jid, figureTitle(jid), mapEvidenceStatus(j.evidenceStatus), true));
      }
    }
    for (const f of crosswalkFactoids) {
      const fromId = str(f.fromJinbutsuId);
      if (fromId) {
        inboundLinks.push(makeLink('factoid-crosswalks-shisouka', str(f.relationKind) || 'crosswalks-to', 'jinbutsu-chishiki', 'Jinbutsu', fromId, figureTitle(fromId), mapEvidenceStatus(f.evidenceStatus), true));
      }
    }

    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'Shisouka',
        pk,
        pkColumn: 'shisoukaId',
        title,
        summary,
        status: mapEvidenceStatus(row.evidenceStatus),
        properties: props,
        outboundLinks,
        inboundLinks,
        sections: [
          { id: 'tradition', heading: 'Tradition & Lineage (ShisouKeifu)', items: traditionItems },
          { id: 'concepts', heading: 'Concepts (ShisouGainen)', items: conceptItems },
          { id: 'sources', heading: 'Primary Sources (ShisouShutten)', items: sourceItems },
          { id: 'influenced-by', heading: 'Influenced By (Inbound ShisoukaKankei)', items: influencedByItems },
          { id: 'influenced', heading: 'Influenced (Outbound ShisoukaKankei)', items: influencedItems },
          { id: 'awai-artifacts', heading: 'Awai Artifact Connections (EikyoKankei & AwaiSeikabutsu)', items: artifactItems },
          { id: 'jinbutsu-crosswalk', heading: 'Contemporary Public Figures Crosswalk (jinbutsu-chishiki)', items: crosswalkItems },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: evidenceItems },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'ShisouKeifu') {
    const row = keifuById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/ShisouKeifu/${pk}` };
    const title = bilingualTitle(row.nameEn, row.nameJa, pk);
    const parentId = str(row.parentKeifuId);
    const children = keifuRows.filter((r) => str(r.parentKeifuId) === pk);
    const thinkers = shisoukaRows.filter((r) => str(r.primaryKeifuId) === pk).sort((a, b) => str(a.shisoukaId).localeCompare(str(b.shisoukaId)));
    const props: { name: string; value: string }[] = [{ name: 'keifuId', value: pk }];
    addPropIfPresent(props, 'nameEn', row.nameEn);
    addPropIfPresent(props, 'nameJa', row.nameJa);
    addPropIfPresent(props, 'era', row.era);
    addPropIfPresent(props, 'parentKeifuId', row.parentKeifuId);
    props.push({ name: 'thinkerCount', value: String(thinkers.length) });
    const outboundLinks = parentId
      ? [makeLink('keifu-parent', 'parent-tradition', 'intellectual-lineage', 'ShisouKeifu', parentId, keifuTitle(parentId), 'observed', false)]
      : [];
    const inboundLinks: WikiLink[] = [
      ...children.map((c) => makeLink('keifu-parent', 'child-tradition', 'intellectual-lineage', 'ShisouKeifu', str(c.keifuId), keifuTitle(str(c.keifuId)), 'observed', false)),
      ...thinkers.map((t) => makeLink('shisouka-keifu', 'primary-tradition', 'intellectual-lineage', 'Shisouka', str(t.shisoukaId), thinkerTitle(str(t.shisoukaId)), mapEvidenceStatus(t.evidenceStatus), false)),
    ];
    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'ShisouKeifu',
        pk,
        pkColumn: 'keifuId',
        title,
        summary: str(row.summary) || title,
        status: 'observed',
        properties: props,
        outboundLinks,
        inboundLinks,
        sections: [
          {
            id: 'thinkers',
            heading: 'Thinkers in Tradition (Shisouka)',
            items: thinkers.map((t) => ({
              label: thinkerTitle(str(t.shisoukaId)),
              detail: str(t.coreContribution),
              meta: str(t.evidenceStatus),
              href: wikiHref('intellectual-lineage', 'Shisouka', str(t.shisoukaId)),
            })),
          },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'Guardrails', detail: GUARDRAIL_NOTE }] },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'ShisouGainen') {
    const row = gainenById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/ShisouGainen/${pk}` };
    const title = bilingualTitle(row.titleEn, row.titleJa, pk);
    const sid = str(row.shisoukaId);
    const artEdges = eikyoRows.filter((r) => str(r.gainenId) === pk);
    const props: { name: string; value: string }[] = [{ name: 'gainenId', value: pk }];
    addPropIfPresent(props, 'titleEn', row.titleEn);
    addPropIfPresent(props, 'titleJa', row.titleJa);
    addPropIfPresent(props, 'shisoukaId', row.shisoukaId);
    addPropIfPresent(props, 'category', row.category);
    addPropIfPresent(props, 'yearIntroduced', row.yearIntroduced);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'nonInference', row.nonInference);
    const ev = mapEvidenceStatus(row.evidenceStatus);
    const outboundLinks: WikiLink[] = [];
    if (sid) outboundLinks.push(makeLink('gainen-shisouka', 'authored-by', 'intellectual-lineage', 'Shisouka', sid, thinkerTitle(sid), ev, false));
    for (const ek of artEdges) {
      const aid = str(ek.seikabutsuId);
      if (aid) outboundLinks.push(makeLink('eikyo-seikabutsu', str(ek.relationKind) || 'targets-artifact', 'intellectual-lineage', 'AwaiSeikabutsu', aid, artifactTitle(aid), mapEvidenceStatus(ek.evidenceStatus), false));
    }
    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'ShisouGainen',
        pk,
        pkColumn: 'gainenId',
        title,
        summary: str(row.definition) || title,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: [
          {
            id: 'awai-artifacts',
            heading: 'Connected Awai Artifacts (EikyoKankei)',
            items: artEdges.map((ek) => ({
              label: artifactTitle(str(ek.seikabutsuId)),
              detail: str(ek.rationale),
              meta: [str(ek.relationKind), str(ek.evidenceStatus)].filter(Boolean).join(' | '),
              href: wikiHref('intellectual-lineage', 'AwaiSeikabutsu', str(ek.seikabutsuId)),
            })),
          },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'nonInference', detail: str(row.nonInference) || GUARDRAIL_NOTE }] },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'ShisouShutten') {
    const row = shuttenRows.find((r) => str(r.shuttenId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/ShisouShutten/${pk}` };
    const sid = str(row.shisoukaId);
    const title = str(row.title) || pk;
    const props: { name: string; value: string }[] = [{ name: 'shuttenId', value: pk }];
    addPropIfPresent(props, 'shisoukaId', row.shisoukaId);
    addPropIfPresent(props, 'title', row.title);
    addPropIfPresent(props, 'publication', row.publication);
    addPropIfPresent(props, 'year', row.year);
    addPropIfPresent(props, 'sourceKind', row.sourceKind);
    addPropIfPresent(props, 'checkedStatus', row.checkedStatus);
    addPropIfPresent(props, 'sourceUrl', safeExternalUrl(row.sourceUrl));
    const ev = mapEvidenceStatus(row.checkedStatus);
    const outboundLinks = sid ? [makeLink('shutten-shisouka', 'primary-source-of', 'intellectual-lineage', 'Shisouka', sid, thinkerTitle(sid), ev, false)] : [];
    const safeUrl = safeExternalUrl(row.sourceUrl);
    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'ShisouShutten',
        pk,
        pkColumn: 'shuttenId',
        title,
        summary: `Primary bibliographic source (${str(row.publication) || str(row.sourceKind) || 'source'}, ${str(row.year) || 'undated'}) for ${thinkerTitle(sid)}.`,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: safeUrl ? [{ id: 'source', heading: 'External Reference', items: [{ label: title, detail: str(row.checkedStatus) || 'checked', sourceUrl: safeUrl }] }] : [],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'AwaiSeikabutsu') {
    const row = seikabutsuById.get(pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/AwaiSeikabutsu/${pk}` };
    const title = str(row.title) || pk;
    const refs = eikyoRows.filter((r) => str(r.seikabutsuId) === pk);
    const props: { name: string; value: string }[] = [{ name: 'seikabutsuId', value: pk }];
    addPropIfPresent(props, 'title', row.title);
    addPropIfPresent(props, 'repo', row.repo);
    addPropIfPresent(props, 'path', row.path);
    addPropIfPresent(props, 'layer', row.layer);
    addPropIfPresent(props, 'linearId', row.linearId);
    addPropIfPresent(props, 'pinnedRef', row.pinnedRef);
    addPropIfPresent(props, 'summary', row.summary);
    props.push({ name: 'referenceEdgeCount', value: String(refs.length) });
    const inboundLinks: WikiLink[] = [];
    for (const ek of refs) {
      const sid = str(ek.shisoukaId);
      const gid = str(ek.gainenId);
      const ev = mapEvidenceStatus(ek.evidenceStatus);
      if (sid) inboundLinks.push(makeLink('eikyo-shisouka', str(ek.relationKind) || 'references-thinker', 'intellectual-lineage', 'Shisouka', sid, thinkerTitle(sid), ev, false));
      if (gid) inboundLinks.push(makeLink('eikyo-gainen', str(ek.relationKind) || 'references-concept', 'intellectual-lineage', 'ShisouGainen', gid, gainenTitle(gid), ev, false));
    }
    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'AwaiSeikabutsu',
        pk,
        pkColumn: 'seikabutsuId',
        title,
        summary: str(row.summary) || `${str(row.repo)}:${str(row.path)}`,
        status: 'observed',
        properties: props,
        outboundLinks: [],
        inboundLinks,
        sections: [
          {
            id: 'references',
            heading: 'Referenced Thinkers & Concepts (EikyoKankei)',
            items: refs.map((ek) => ({
              label: `${thinkerTitle(str(ek.shisoukaId))} — ${gainenTitle(str(ek.gainenId))}`,
              detail: [str(ek.rationale), str(ek.nonInference) ? `Non-inference: ${str(ek.nonInference)}` : ''].filter(Boolean).join(' — '),
              meta: [str(ek.relationKind), str(ek.evidenceStatus)].filter(Boolean).join(' | '),
              href: wikiHref('intellectual-lineage', 'Shisouka', str(ek.shisoukaId)),
            })),
          },
          { id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'Guardrails', detail: GUARDRAIL_NOTE }] },
        ],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'ShisoukaKankei') {
    const row = skankeiRows.find((r) => str(r.skankeiId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/ShisoukaKankei/${pk}` };
    const fromId = str(row.fromShisoukaId);
    const toId = str(row.toShisoukaId);
    const rel = str(row.relationKind) || 'related-to';
    const title = `${thinkerTitle(fromId)} — ${rel} — ${thinkerTitle(toId)}`;
    const props: { name: string; value: string }[] = [{ name: 'skankeiId', value: pk }];
    addPropIfPresent(props, 'fromShisoukaId', row.fromShisoukaId);
    addPropIfPresent(props, 'toShisoukaId', row.toShisoukaId);
    addPropIfPresent(props, 'relationKind', row.relationKind);
    addPropIfPresent(props, 'yearGap', row.yearGap);
    addPropIfPresent(props, 'evidenceRef', row.evidenceRef);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'summary', row.summary);
    const ev = mapEvidenceStatus(row.evidenceStatus);
    const outboundLinks: WikiLink[] = [];
    if (fromId) outboundLinks.push(makeLink('skankei-from-shisouka', 'from-thinker', 'intellectual-lineage', 'Shisouka', fromId, thinkerTitle(fromId), ev, false));
    if (toId) outboundLinks.push(makeLink('skankei-to-shisouka', 'to-thinker', 'intellectual-lineage', 'Shisouka', toId, thinkerTitle(toId), ev, false));
    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'ShisoukaKankei',
        pk,
        pkColumn: 'skankeiId',
        title,
        summary: str(row.summary) || title,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: [{ id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'evidenceRef', detail: str(row.evidenceRef) || GUARDRAIL_NOTE }] }],
        basisCidOverride,
      }),
    };
  }

  if (objectType === 'EikyoKankei') {
    const row = eikyoRows.find((r) => str(r.kankeiId) === pk);
    if (!row) return { ok: false, status: 404, error: 'unknown-object', detail: `no verified row for intellectual-lineage/EikyoKankei/${pk}` };
    const sid = str(row.shisoukaId);
    const gid = str(row.gainenId);
    const aid = str(row.seikabutsuId);
    const rel = str(row.relationKind) || 'related-to';
    const title = `${thinkerTitle(sid)} — ${rel} — ${artifactTitle(aid)}`;
    const props: { name: string; value: string }[] = [{ name: 'kankeiId', value: pk }];
    addPropIfPresent(props, 'shisoukaId', row.shisoukaId);
    addPropIfPresent(props, 'gainenId', row.gainenId);
    addPropIfPresent(props, 'seikabutsuId', row.seikabutsuId);
    addPropIfPresent(props, 'relationKind', row.relationKind);
    addPropIfPresent(props, 'fromType', row.fromType);
    addPropIfPresent(props, 'fromId', row.fromId);
    addPropIfPresent(props, 'toType', row.toType);
    addPropIfPresent(props, 'toId', row.toId);
    addPropIfPresent(props, 'rationale', row.rationale);
    addPropIfPresent(props, 'evidenceRef', row.evidenceRef);
    addPropIfPresent(props, 'evidenceStatus', row.evidenceStatus);
    addPropIfPresent(props, 'nonInference', row.nonInference);
    const ev = mapEvidenceStatus(row.evidenceStatus);
    const outboundLinks: WikiLink[] = [];
    if (sid) outboundLinks.push(makeLink('eikyo-shisouka', 'references-thinker', 'intellectual-lineage', 'Shisouka', sid, thinkerTitle(sid), ev, false));
    if (gid) outboundLinks.push(makeLink('eikyo-gainen', 'references-concept', 'intellectual-lineage', 'ShisouGainen', gid, gainenTitle(gid), ev, false));
    if (aid) outboundLinks.push(makeLink('eikyo-seikabutsu', 'targets-artifact', 'intellectual-lineage', 'AwaiSeikabutsu', aid, artifactTitle(aid), ev, false));
    return {
      ok: true,
      card: buildCard({
        domain: 'intellectual-lineage',
        objectType: 'EikyoKankei',
        pk,
        pkColumn: 'kankeiId',
        title,
        summary: str(row.rationale) || title,
        status: ev,
        properties: props,
        outboundLinks,
        inboundLinks: [],
        sections: [{ id: 'evidence-limit', heading: 'Evidence Limit & Guardrails', items: [{ label: 'nonInference', detail: str(row.nonInference) || GUARDRAIL_NOTE }] }],
        basisCidOverride,
      }),
    };
  }

  return { ok: false, status: 404, error: 'unknown-object-type', detail: `unknown objectType for domain intellectual-lineage: ${objectType}` };
}

export function resolveKotobaDomainWikiObject(
  domain: LiveKotobaWikiDomainId,
  objectType: string,
  pk: string,
  snapshots: KotobaWikiSnapshots,
  options?: { basisCidOverride?: string | null },
): WikiResolveResult {
  if (!SEGMENT_RE.test(objectType) || !SEGMENT_RE.test(pk)) {
    return { ok: false, status: 400, error: 'invalid-object-segment', detail: 'objectType and primary key segments are invalid' };
  }
  return domain === 'jinbutsu-chishiki'
    ? resolveJinbutsuDomain(objectType, pk, snapshots, options?.basisCidOverride)
    : resolveLineageDomain(objectType, pk, snapshots, options?.basisCidOverride);
}

type SearchSpec = {
  domainId: LiveKotobaWikiDomainId;
  objectType: string;
  pkCol: string;
  isPrimaryPerson: boolean;
  isEdge: boolean;
  titleFields: readonly string[];
  secondaryFields: readonly string[];
  displayTitle: (row: Record<string, unknown>, pk: string) => string;
};

const SEARCH_SPECS: ReadonlyArray<SearchSpec> = Object.freeze([
  { domainId: 'jinbutsu-chishiki', objectType: 'Jinbutsu', pkCol: 'jinbutsuId', isPrimaryPerson: true, isEdge: false, titleFields: ['nameEn', 'nameJa'], secondaryFields: ['publicSummary', 'primaryRole', 'secondaryRoles', 'wikidataQid', 'lineageShisoukaId'], displayTitle: (r, pk) => bilingualTitle(r.nameEn, r.nameJa, pk) },
  { domainId: 'jinbutsu-chishiki', objectType: 'Soshiki', pkCol: 'soshikiId', isPrimaryPerson: false, isEdge: false, titleFields: ['nameEn', 'nameJa'], secondaryFields: ['summary', 'orgKind', 'wikidataQid'], displayTitle: (r, pk) => bilingualTitle(r.nameEn, r.nameJa, pk) },
  { domainId: 'jinbutsu-chishiki', objectType: 'JinbutsuBunya', pkCol: 'bunyaId', isPrimaryPerson: false, isEdge: false, titleFields: ['nameEn', 'nameJa'], secondaryFields: ['summary'], displayTitle: (r, pk) => bilingualTitle(r.nameEn, r.nameJa, pk) },
  { domainId: 'jinbutsu-chishiki', objectType: 'KenkyuKonkyo', pkCol: 'kenkyuId', isPrimaryPerson: false, isEdge: false, titleFields: ['title'], secondaryFields: ['authors', 'venue', 'domain', 'keyFinding'], displayTitle: (r, pk) => str(r.title) || pk },
  { domainId: 'jinbutsu-chishiki', objectType: 'JinbutsuShutten', pkCol: 'shuttenId', isPrimaryPerson: false, isEdge: false, titleFields: ['title'], secondaryFields: ['jinbutsuId', 'sourceKind'], displayTitle: (r, pk) => str(r.title) || pk },
  { domainId: 'jinbutsu-chishiki', objectType: 'ShozokuKankei', pkCol: 'shozokuId', isPrimaryPerson: false, isEdge: true, titleFields: ['roleKind', 'jinbutsuId', 'soshikiId'], secondaryFields: [], displayTitle: (r, pk) => `${str(r.jinbutsuId)} / ${str(r.roleKind)} / ${str(r.soshikiId)}` || pk },
  { domainId: 'jinbutsu-chishiki', objectType: 'EikyoFactoid', pkCol: 'factoidId', isPrimaryPerson: false, isEdge: true, titleFields: ['targetTitle', 'relationKind', 'fromJinbutsuId', 'toJinbutsuId', 'lineageShisoukaId'], secondaryFields: ['claimSourceTitle'], displayTitle: (r, pk) => `${str(r.fromJinbutsuId)} -> ${str(r.targetTitle) || str(r.toJinbutsuId) || str(r.lineageShisoukaId) || pk}` },
  { domainId: 'intellectual-lineage', objectType: 'Shisouka', pkCol: 'shisoukaId', isPrimaryPerson: true, isEdge: false, titleFields: ['nameEn', 'nameJa'], secondaryFields: ['coreContribution', 'primaryKeifuId'], displayTitle: (r, pk) => bilingualTitle(r.nameEn, r.nameJa, pk) },
  { domainId: 'intellectual-lineage', objectType: 'ShisouKeifu', pkCol: 'keifuId', isPrimaryPerson: false, isEdge: false, titleFields: ['nameEn', 'nameJa'], secondaryFields: ['summary', 'era'], displayTitle: (r, pk) => bilingualTitle(r.nameEn, r.nameJa, pk) },
  { domainId: 'intellectual-lineage', objectType: 'ShisouGainen', pkCol: 'gainenId', isPrimaryPerson: false, isEdge: false, titleFields: ['titleEn', 'titleJa'], secondaryFields: ['definition', 'category', 'shisoukaId'], displayTitle: (r, pk) => bilingualTitle(r.titleEn, r.titleJa, pk) },
  { domainId: 'intellectual-lineage', objectType: 'AwaiSeikabutsu', pkCol: 'seikabutsuId', isPrimaryPerson: false, isEdge: false, titleFields: ['title'], secondaryFields: ['summary', 'repo', 'path', 'linearId', 'layer'], displayTitle: (r, pk) => str(r.title) || pk },
  { domainId: 'intellectual-lineage', objectType: 'ShisouShutten', pkCol: 'shuttenId', isPrimaryPerson: false, isEdge: false, titleFields: ['title'], secondaryFields: ['publication', 'shisoukaId', 'sourceKind'], displayTitle: (r, pk) => str(r.title) || pk },
  { domainId: 'intellectual-lineage', objectType: 'ShisoukaKankei', pkCol: 'skankeiId', isPrimaryPerson: false, isEdge: true, titleFields: ['relationKind', 'fromShisoukaId', 'toShisoukaId'], secondaryFields: ['summary'], displayTitle: (r, pk) => `${str(r.fromShisoukaId)} -> ${str(r.toShisoukaId)}` || pk },
  { domainId: 'intellectual-lineage', objectType: 'EikyoKankei', pkCol: 'kankeiId', isPrimaryPerson: false, isEdge: true, titleFields: ['relationKind', 'shisoukaId', 'gainenId', 'seikabutsuId'], secondaryFields: ['rationale'], displayTitle: (r, pk) => `${str(r.shisoukaId)} -> ${str(r.seikabutsuId)}` || pk },
]);

export function searchKotobaDomainWiki(
  snapshots: KotobaWikiSnapshots,
  input: { query: string; domain?: string; objectType?: string; limit?: number },
): WikiSearchHit[] {
  const needle = input.query.trim().toLowerCase();
  if (!needle) return [];
  const limit = input.limit === undefined ? WIKI_SEARCH_MAX_LIMIT : Math.max(1, Math.min(input.limit, WIKI_SEARCH_MAX_LIMIT));
  const ranked: { tier: number; hit: WikiSearchHit }[] = [];

  for (const spec of SEARCH_SPECS) {
    if (input.domain && spec.domainId !== input.domain) continue;
    if (input.objectType && spec.objectType !== input.objectType) continue;
    const tables = spec.domainId === 'jinbutsu-chishiki' ? snapshots.jinbutsu : snapshots.lineage;
    const rows = getTableRows(tables, spec.objectType);
    for (const row of rows) {
      const pk = str(row[spec.pkCol]);
      if (!pk) continue;
      const pkLower = pk.toLowerCase();
      const titleValues = spec.titleFields.map((f) => str(row[f]).toLowerCase()).filter(Boolean);
      const exactTitle = !spec.isEdge && (pkLower === needle || titleValues.some((v) => v === needle));
      const inTitle = pkLower.includes(needle) || titleValues.some((v) => v.includes(needle));
      const inSecondary = spec.secondaryFields.some((f) => str(row[f]).toLowerCase().includes(needle));
      let tier = -1;
      if (exactTitle && spec.objectType !== 'JinbutsuShutten' && spec.objectType !== 'ShisouShutten') {
        tier = 0;
      } else if (spec.isPrimaryPerson && inTitle) {
        tier = 1;
      } else if (!spec.isEdge && inTitle) {
        tier = 2;
      } else if (!spec.isEdge && inSecondary) {
        tier = 3;
      } else if (spec.isEdge && (inTitle || inSecondary)) {
        tier = 4;
      }
      if (tier < 0) continue;
      ranked.push({
        tier,
        hit: {
          domainId: spec.domainId,
          objectType: spec.objectType,
          primaryKey: pk,
          title: spec.displayTitle(row, pk),
          kind: 'object',
          href: wikiHref(spec.domainId, spec.objectType, pk),
        },
      });
    }
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.hit.href < b.hit.href ? -1 : a.hit.href > b.hit.href ? 1 : 0;
  });

  const seen = new Set<string>();
  const out: WikiSearchHit[] = [];
  for (const item of ranked) {
    if (seen.has(item.hit.href)) continue;
    seen.add(item.hit.href);
    out.push(item.hit);
    if (out.length >= limit) break;
  }
  return out;
}
