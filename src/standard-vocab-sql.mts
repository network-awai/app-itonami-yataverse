/**
 * Standard-vocabulary SQL projection (codex:standard-vocab-100).
 *
 * Inputs are the generated canonical files in network-awai-apex:
 *   ontology/evidence/standard-vocabulary-coverage.json
 *   ontology/domains/standard-vocabulary/rows.kotoba
 *
 * The SQL snapshot is sharded under the Worker limits (10,000 facts / 8 MiB).
 * Every row is metadata-only and carries fullTextBytesHeld=0 and piiExcluded=true.
 * The snapshot builder is deterministic and never reads secrets or writes port 8788.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql } from './ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const STANDARD_VOCAB_SCHEMA = 'yataverse.standard-vocab.snapshot/v1' as const;
export const STANDARD_VOCAB_CONNECTOR = 'standard-vocab' as const;
export const STANDARD_VOCAB_OBJECT_TYPES = [
  {
    id: 'StandardFamily', name: '標準語彙ファミリー',
    meaning: 'A measured or explicitly unknown standard family, with access class, denominator, collected count and SQL visibility.',
    titleProperty: 'familyId',
    attributes: {
      familyId: 'string', publisher: 'string', officialUrl: 'string', accessClass: 'string', license: 'string',
      requiresOwner: 'boolean', metadataOnly: 'boolean', denominator: 'long', collected: 'long', missing: 'long',
      coverageRatio: 'double', denominatorState: 'string', countSourceUrl: 'string', countMethod: 'string',
      unknownReason: 'string', ontologyFile: 'string', schemeId: 'string', staleState: 'string',
      sqlVisible: 'string', observedAt: 'string', fullTextBytesHeld: 'long', piiExcluded: 'boolean',
    },
  },
  {
    id: 'StandardReport', name: '標準レポート',
    meaning: 'One public W3C catalogue report metadata row; title and link only, never standard prose.',
    titleProperty: 'reportId',
    attributes: {
      reportId: 'string', familyId: 'string', title: 'string', url: 'string', maturity: 'string', date: 'string',
      family: 'string', fullTextBytesHeld: 'long', piiExcluded: 'boolean',
    },
  },
  {
    id: 'StandardScheme', name: '標準スキーム',
    meaning: 'A per-scheme denominator and collected row, including overlap aliases and SQL visibility.',
    titleProperty: 'schemeId',
    attributes: {
      schemeId: 'string', familyId: 'string', standardCode: 'string', denominator: 'long', collected: 'long',
      missing: 'long', coverageRatio: 'double', denominatorState: 'string', officialUrl: 'string', countSourceUrl: 'string',
      countMethod: 'string', license: 'string', ontologyFile: 'string', wave: 'string', staleState: 'string',
      sqlVisible: 'string', requiresOwner: 'boolean', metadataOnly: 'boolean', duplicateOf: 'string',
      fullTextBytesHeld: 'long', piiExcluded: 'boolean',
    },
  },
  {
    id: 'StandardCodebook', name: '標準コードブック',
    meaning: 'One public codebook code row with provenance, metadata-only and PII guards.',
    titleProperty: 'code',
    attributes: {
      rowId: 'string', schemeId: 'string', familyId: 'string', code: 'string', codeKind: 'string', parentCode: 'string',
      sourceUrl: 'string', observedAt: 'string', license: 'string', requiresOwner: 'boolean', metadataOnly: 'boolean',
      fullTextBytesHeld: 'long', piiExcluded: 'boolean',
    },
  },
] as const;

export interface StandardFamilyRow {
  familyId: string; publisher: string; officialUrl: string; accessClass: string; license: string;
  requiresOwner: boolean; metadataOnly: boolean; denominator: number | null; collected: number;
  missing: number | null; coverageRatio: number | null; denominatorState: string;
  countSourceUrl: string | null; countMethod: string; unknownReason: string | null;
  ontologyFile: string; schemeId: string; staleState: string; sqlVisible: string;
  observedAt: string; fullTextBytesHeld: 0; piiExcluded: true;
}

export interface StandardReportRow {
  reportId: string; familyId: string; title: string; url: string; maturity: string; date: string; family: string;
  fullTextBytesHeld: 0; piiExcluded: true;
}

export interface StandardSchemeRow {
  schemeId: string; familyId: string; standardCode: string; denominator: number | null; collected: number;
  missing: number | null; coverageRatio: number | null; denominatorState: string; officialUrl: string;
  countSourceUrl: string | null; countMethod: string; license: string; ontologyFile: string; wave: string;
  staleState: string; sqlVisible: string; requiresOwner: boolean; metadataOnly: boolean;
  duplicateOf: string | null; fullTextBytesHeld: 0; piiExcluded: true;
}

export interface StandardCodebookRow {
  rowId: string; schemeId: string; familyId: string; code: string; codeKind: string; parentCode: string;
  sourceUrl: string; observedAt: string; license: string; requiresOwner: boolean; metadataOnly: boolean;
  fullTextBytesHeld: 0; piiExcluded: true;
}

export interface StandardVocabularyInput {
  readonly rows: readonly StandardFamilyRow[];
  readonly reports: readonly StandardReportRow[];
  readonly schemes: readonly StandardSchemeRow[];
  readonly codebookRows: readonly StandardCodebookRow[];
  readonly sourceSha256: string;
  readonly codebookSourceSha256?: string;
}

function sha256(s: string): string { return crypto.createHash('sha256').update(s).digest('hex'); }

function parseKotobaInstance(text: string, classLocalName: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const re = new RegExp(`\\(instance\\s+:[\\w.-]+/${classLocalName}\\s+:[^\\s()]+`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let i = re.lastIndex;
    const props: Record<string, unknown> = {};
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
    const atom = (): unknown => {
      ws();
      if (text[i] === '"') { let j = i + 1, v = ''; while (text[j] !== '"') { if (text[j] === '\\') { v += JSON.parse(`"${text.slice(j, j + 2)}"`); j += 2; } else v += text[j++]; } i = j + 1; return v; }
      if (text[i] === '[') { i++; const arr: unknown[] = []; for (;;) { ws(); if (text[i] === ']') { i++; return arr; } arr.push(atom()); } }
      let j = i; while (j < text.length && !/[\s()\[\]]/.test(text[j])) j++;
      const tok = text.slice(i, j); i = j;
      if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
      if (tok === 'true' || tok === 'false') return tok === 'true';
      if (tok === 'nil') return null;
      return tok;
    };
    for (;;) {
      ws(); if (text[i] === ')') { i++; break; }
      if (text[i] !== '(') throw new Error(`standard-vocab: malformed ${classLocalName} instance`);
      i++; ws();
      let j = i; while (!/[\s)]/.test(text[j])) j++;
      const key = text.slice(i + 1, j); i = j;
      props[key] = atom(); ws();
      if (text[i] !== ')') throw new Error(`standard-vocab: property ${key} has more than one value`);
      i++;
    }
    out.push(props); re.lastIndex = i;
  }
  return out;
}

export function loadStandardVocabulary(apexRoot: string, itonamiRoot?: string): StandardVocabularyInput {
  const receiptPath = path.join(apexRoot, 'ontology/evidence/standard-vocabulary-coverage.json');
  const rowsPath = path.join(apexRoot, 'ontology/domains/standard-vocabulary/rows.kotoba');
  if (!fs.existsSync(receiptPath) || !fs.existsSync(rowsPath)) throw new Error('standard-vocab: run node ontology/scripts/standard-vocab.mts --mode validate-and-execute in apex first');
  const receiptText = fs.readFileSync(receiptPath, 'utf8');
  const receipt = JSON.parse(receiptText) as { rows?: StandardFamilyRow[]; schemes?: StandardSchemeRow[]; summary?: { w3cReports?: number } };
  const rows = receipt.rows ?? [];
  const kotoba = fs.readFileSync(rowsPath, 'utf8');
  const reports = parseKotobaInstance(kotoba, 'StandardReport').map((p) => ({
    reportId: String(p['report-id'] ?? ''), familyId: String(p['family-id'] ?? 'w3c-tr'), title: String(p.title ?? ''),
    url: String(p.url ?? ''), maturity: String(p.maturity ?? ''), date: String(p.date ?? ''), family: String(p.family ?? ''),
    fullTextBytesHeld: 0 as const, piiExcluded: true as const,
  }));
  if (rows.length === 0) throw new Error('standard-vocab: canonical coverage receipt has no rows');
  if (reports.length !== Number(receipt.summary?.w3cReports ?? 0)) throw new Error(`standard-vocab: W3C report count ${reports.length} differs from receipt ${receipt.summary?.w3cReports}`);
  const schemes = receipt.schemes ?? [];
  if (schemes.length === 0) throw new Error('standard-vocab: canonical coverage receipt has no scheme rows');
  const codebookRows = itonamiRoot ? loadExistingCodebookRows(itonamiRoot, schemes, rows[0]?.observedAt ?? new Date().toISOString()) : [];
  const w3cScheme = schemes.find((x) => x.schemeId === 'w3c-tr');
  for (const r of reports) {
    codebookRows.push({
      rowId: `w3c-tr:${r.reportId}`, schemeId: 'w3c-tr', familyId: 'w3c-tr', code: r.reportId, codeKind: r.maturity,
      parentCode: r.family, sourceUrl: r.url, observedAt: r.date || (rows[0]?.observedAt ?? new Date().toISOString()),
      license: w3cScheme?.license ?? 'W3C Document License / W3C Software and Document Notice', requiresOwner: false,
      metadataOnly: true, fullTextBytesHeld: 0, piiExcluded: true,
    });
  }
  return { rows, reports, schemes, codebookRows, sourceSha256: sha256(receiptText + kotoba), codebookSourceSha256: sha256(JSON.stringify(codebookRows)) };
}

function loadExistingCodebookRows(itonamiRoot: string, schemes: readonly StandardSchemeRow[], observedAt: string): StandardCodebookRow[] {
  const out: StandardCodebookRow[] = [];
  const add = (schemeId: string, code: string, codeKind: string, parentCode: string, sourceUrl: string, license: string, requiresOwner: boolean, metadataOnly = true) => {
    const s = schemes.find((x) => x.schemeId === schemeId);
    if (!s) return;
    out.push({
      rowId: `${schemeId}:${code}`, schemeId, familyId: s.familyId, code, codeKind, parentCode, sourceUrl,
      observedAt, license, requiresOwner, metadataOnly, fullTextBytesHeld: 0, piiExcluded: true,
    });
  };
  const oacPath = path.join(itonamiRoot, 'ontology/oac-keisan-dataset.mts');
  if (fs.existsSync(oacPath)) {
    const text = fs.readFileSync(oacPath, 'utf8');
    const schemeTable = JSON.parse((/const OAC_SCHEME_TABLE = (\[[^;]+\]) as const;/.exec(text) ?? [])[1] ?? '[]') as string[];
    const levelTable = JSON.parse((/const OAC_LEVEL_TABLE = (\[[^;]+\]) as const;/.exec(text) ?? [])[1] ?? '[]') as string[];
    const tupleMatch = /const OAC_KEISAN_NODE_TUPLES[^=]*= (\[[\s\S]*?\]) as const;/.exec(text);
    const tuples = JSON.parse(tupleMatch?.[1] ?? '[]') as unknown[][];
    for (let i = 0; i < tuples.length; i++) {
      const t = tuples[i]; const schemeId = schemeTable[Number(t[1])] ?? ''; const s = schemes.find((x) => x.schemeId === schemeId);
      add(schemeId, String(t[0]), levelTable[Number(t[2])] ?? 'code', Number(t[3]) >= 0 ? `${schemeId}:${String(tuples[Number(t[3])]?.[0] ?? '')}` : '', s?.officialUrl ?? '', s?.license ?? 'public codebook metadata', s?.requiresOwner ?? false);
    }
  }
  const entityFiles = [
    process.env.STANDARD_VOCAB_WAVE5_ENTITIES ?? '/Volumes/Extreme SSD/261201-development/.agent-output/wave5-sekai-chishiki-20261215/entities.ndjson',
    process.env.STANDARD_VOCAB_WAVE67_ENTITIES ?? '/Volumes/Extreme SSD/261201-development/.agent-output/wave67-sekai-chishiki-20261215/entities.ndjson',
  ];
  for (const ndjsonPath of entityFiles) {
    if (!fs.existsSync(ndjsonPath)) continue;
    for (const line of fs.readFileSync(ndjsonPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const r = JSON.parse(line) as { taikeiId?: string; codeToken?: string; domainCategory?: string; entityClass?: string; metaTag?: string; targetNodeIds?: string[] };
      const s = schemes.find((x) => x.schemeId === r.taikeiId);
      if (!s || !r.codeToken) continue;
      add(s.schemeId, r.codeToken, r.domainCategory ?? r.entityClass ?? 'code', r.metaTag ?? (r.targetNodeIds?.join(',') ?? ''), s.officialUrl, s.license, s.requiresOwner);
    }
  }
  return out;
}

function assertNoProse(input: StandardVocabularyInput): void {
  for (const r of input.rows) {
    if (r.fullTextBytesHeld !== 0 || r.piiExcluded !== true) throw new Error(`standard-vocab: family ${r.familyId} violates fullTextBytesHeld=0/piiExcluded=true`);
    if (r.accessClass === 'metadata-only-paid' && (!r.metadataOnly || !r.requiresOwner)) throw new Error(`standard-vocab: paid family ${r.familyId} must be metadata-only and requiresOwner`);
    if (r.denominatorState === 'unknown' && (r.denominator !== null || r.coverageRatio !== null)) throw new Error(`standard-vocab: unknown denominator ${r.familyId} must be null`);
  }
  for (const r of input.reports) if (r.fullTextBytesHeld !== 0 || r.piiExcluded !== true) throw new Error('standard-vocab: report row violates metadata guards');
  for (const r of input.schemes) {
    if (r.fullTextBytesHeld !== 0 || r.piiExcluded !== true) throw new Error(`standard-vocab: scheme ${r.schemeId} violates metadata guards`);
    if (r.denominatorState === 'unknown' && (r.denominator !== null || r.coverageRatio !== null)) throw new Error(`standard-vocab: scheme ${r.schemeId} unknown denominator must be null`);
  }
  for (const r of input.codebookRows) {
    if (r.fullTextBytesHeld !== 0 || r.piiExcluded !== true) throw new Error(`standard-vocab: codebook row ${r.rowId} violates metadata guards`);
  }
}

function fact(type: string, key: string, props: Record<string, unknown>): Record<string, unknown> & { id: string; connectorId: string } {
  const id = `${type}:${key}`;
  return { id, iri: `urn:standard-vocab:${sha256(id).slice(0, 16)}`, connectorId: `${STANDARD_VOCAB_CONNECTOR}.${type}`, ...props };
}

export function standardVocabularyFacts(input: StandardVocabularyInput): { families: ReturnType<typeof fact>[]; reports: ReturnType<typeof fact>[]; schemes: ReturnType<typeof fact>[]; codebook: ReturnType<typeof fact>[] } {
  assertNoProse(input);
  const families = input.rows.map((r) => fact('StandardFamily', r.familyId, { ...r }));
  const reports = input.reports.map((r) => fact('StandardReport', sha256(r.reportId).slice(0, 24), { ...r }));
  const schemes = input.schemes.map((r) => fact('StandardScheme', r.schemeId, { ...r }));
  const codebook = input.codebookRows.map((r) => fact('StandardCodebook', sha256(r.rowId).slice(0, 24), { ...r }));
  return { families, reports, schemes, codebook };
}

function pack<T>(items: readonly T[], prefix: string, maxFacts: number): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (let i = 0, n = 0; i < items.length; i += maxFacts, n++) out[`${prefix}-${String(n).padStart(2, '0')}`] = items.slice(i, i + maxFacts);
  return out;
}

export function buildStandardVocabularySnapshots(input: StandardVocabularyInput): Record<string, { basisCid: string; facts: number; carBytes: Uint8Array; rowCount: number }> {
  const facts = standardVocabularyFacts(input);
  facts.codebook.sort((a, b) => String(a.schemeId).localeCompare(String(b.schemeId)) || String(a.code).localeCompare(String(b.code)));
  const groups: Record<string, ReturnType<typeof fact>[]> = { 'standard-families-00': [...facts.families, ...facts.schemes], ...pack(facts.reports, 'standard-reports', 1000), ...pack(facts.codebook, 'standard-codebooks', 1500) };
  const out: Record<string, { basisCid: string; facts: number; carBytes: Uint8Array; rowCount: number }> = {};
  for (const [name, rows] of Object.entries(groups)) {
    if (rows.length === 0) continue;
    const snap = buildOntologySnapshot({
      id: `standard-vocab.${name}`, includeDefaults: false, baseIri: 'urn:standard-vocab:',
      objectTypes: STANDARD_VOCAB_OBJECT_TYPES.filter((o) => rows.some((r) => r.id.startsWith(`${o.id}:`))).map((o) => ({
        id: o.id, name: o.name, key: ['id'], titleProperty: o.titleProperty, attributes: { ...o.attributes },
      })),
      connectors: STANDARD_VOCAB_OBJECT_TYPES.filter((o) => rows.some((r) => r.id.startsWith(`${o.id}:`))).map((o) => ({
        id: `${STANDARD_VOCAB_CONNECTOR}.${o.id}`, name: `standard-vocab ${o.id}`, objectType: o.id, status: 'implemented',
      })),
      facts: rows,
    }, { limits: WORKER_SNAPSHOT_LIMITS });
    verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
    out[name] = { basisCid: snap.basisCid, facts: rows.length, carBytes: snap.carBytes, rowCount: rows.length };
  }
  return out;
}

export function executeStandardVocabularySql(snapshot: ReturnType<typeof verifyOntologySnapshot>, query: string): Record<string, unknown>[] {
  const res = executeSql(snapshot, query, { limits: { maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 } });
  if (Array.isArray(res.rows) && res.rows.length && Array.isArray(res.rows[0]) && Array.isArray(res.columns)) {
    const cols = res.columns.map((c: unknown) => (typeof c === 'string' ? c : (c as { name: string }).name));
    return (res.rows as unknown[][]).map((row) => Object.fromEntries(cols.map((c, i) => [c, row[i]])));
  }
  return (res.rows ?? []) as Record<string, unknown>[];
}

export function standardVocabularyLiveQueries(snapshotNames: readonly string[] = []): readonly { name: string; query: string }[] {
  const queries: Array<{ name: string; query: string }> = [
    { name: 'standard-families-00', query: 'SELECT COUNT(*) AS n FROM StandardFamily' },
    { name: 'standard-families-00', query: 'SELECT COUNT(*) AS n FROM StandardScheme' },
    { name: 'standard-families-00', query: 'SELECT schemeId, familyId, collected, denominator, denominatorState, staleState, sqlVisible FROM StandardScheme ORDER BY schemeId' },
    { name: 'standard-families-00', query: 'SELECT familyId, denominator, collected, missing, coverageRatio, denominatorState, sqlVisible FROM StandardFamily ORDER BY familyId' },
  ];
  for (const name of snapshotNames.filter((n) => n.startsWith('standard-reports-'))) {
    queries.push({ name, query: 'SELECT COUNT(*) AS n FROM StandardReport' });
    queries.push({ name, query: "SELECT COUNT(*) AS n FROM StandardReport WHERE maturity = 'Standard'" });
  }
  for (const name of snapshotNames.filter((n) => n.startsWith('standard-codebooks-'))) {
    queries.push({ name, query: 'SELECT schemeId, COUNT(*) AS n FROM StandardCodebook GROUP BY schemeId' });
  }
  return queries;
}

export function standardVocabularyReceipt(
  input: StandardVocabularyInput,
  snapshots: Record<string, { basisCid: string; facts: number; rowCount: number }>,
  live: Array<{ name: string; basisCid: string; query: string; status: number; rowCount: number; scalarCount: number | null; rows?: Record<string, unknown>[] }>,
  codebookCounts: Record<string, number>,
  reportCount: number,
  standardReportCount: number,
  observedAt: string,
): Record<string, unknown> {
  const familyMembers: Record<string, readonly string[]> = {
    'w3c-tr': ['w3c-tr'],
    'ietf-rfc': ['sekai-ietf-rfc-catalog'],
    'schema-org': ['sekai-schema-org'],
    'oac-bunrui-12': input.schemes.filter((s) => s.schemeId.startsWith('bunrui-')).map((s) => s.schemeId),
    'wave5-codebooks-12': ['sekai-geonames-countries','sekai-iso4217','sekai-iso10383-mic','sekai-iso639-3','sekai-iana-tzdb','sekai-qudt-si-units','sekai-iupac-elements','sekai-who-atc','sekai-openalex-taxonomy','sekai-schema-org','sekai-iana-internet-alloc','sekai-ietf-rfc-catalog'],
    'wave67-codebooks-11': input.schemes.filter((s) => !s.schemeId.startsWith('bunrui-') && !['w3c-tr','sekai-geonames-countries','sekai-iso4217','sekai-iso10383-mic','sekai-iso639-3','sekai-iana-tzdb','sekai-qudt-si-units','sekai-iupac-elements','sekai-who-atc','sekai-openalex-taxonomy','sekai-schema-org','sekai-iana-internet-alloc','sekai-ietf-rfc-catalog'].includes(s.schemeId)).map((s) => s.schemeId),
  };
  const countFamily = (familyId: string): number => (familyMembers[familyId] ?? []).reduce((n, id) => n + (codebookCounts[id] ?? 0), 0);
  const rows = input.rows.map((r) => {
    const snap = snapshots['standard-families-00'] ?? null;
    const visible = live.find((l) => l.name === 'standard-families-00' && l.query.includes('familyId') && l.status === 200 && l.rowCount > 0);
    const familyCount = countFamily(r.familyId);
    return {
      ...r,
      snapshotBasisCid: snap?.basisCid ?? null,
      sqlVisible: visible && familyCount > 0 ? 'verified' : 'unknown',
      liveSqlRowCount: familyCount,
      remainingBlocker: r.denominatorState === 'unknown' ? r.unknownReason : null,
    };
  });
  return {
    ok: live.every((l) => l.status === 200) && reportCount === input.reports.length && standardReportCount === input.reports.filter((r) => r.maturity === 'Standard').length && input.schemes.every((s) => (codebookCounts[s.schemeId] ?? 0) > 0),
    schemaVersion: 'awai-standard-vocabulary-sql-receipt/v1',
    scope: 'codex:standard-vocab-100',
    botItem: 1353,
    observedAt,
    sourceSha256: input.sourceSha256,
    codebookSourceSha256: input.codebookSourceSha256 ?? null,
    snapshots: Object.fromEntries(Object.entries(snapshots).map(([k, v]) => [k, { basisCid: v.basisCid, facts: v.facts, rowCount: v.rowCount }])),
    live,
    reportCount,
    standardReportCount,
    codebookCounts,
    rows,
    schemes: input.schemes.map((s) => ({
      ...s,
      sqlVisible: (codebookCounts[s.schemeId] ?? 0) > 0 ? 'verified' : 'unknown',
      liveSqlRowCount: codebookCounts[s.schemeId] ?? 0,
      codeRowsSqlVisible: (codebookCounts[s.schemeId] ?? 0) > 0,
      remainingBlocker: s.denominatorState === 'unknown' ? 'denominator unknown' : s.duplicateOf ? `overlap alias of ${s.duplicateOf}` : null,
    })),
    guards: { storageBackend: 'backblaze-b2', r2Used: false, fullTextBytesHeld: 0, piiExcluded: true, port8788Touched: false },
  };
}
