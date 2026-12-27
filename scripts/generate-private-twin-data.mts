#!/usr/bin/env node
// Generate ontology/shiteki-jinmyaku-e2ee/dataset.generated.mts from the verified
// local B2 snapshot CAR for shiteki-jinmyaku-e2ee (codex:JUN-1882, parent JUN-1843).
// Verifies every table's count and tupleChecksum against shiteki-jinmyaku-e2ee.readback.json
// before writing pure browser-safe TypeScript (zero node:* imports, zero real PII/keys).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeSql } from '../src/ontology-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import { tupleChecksum } from '../src/kotoba-domain-sql.mts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_PATH = path.join(ROOT, 'ontology/kotoba-domains/registry.json');
const READBACK_PATH = path.join(ROOT, 'ontology/kotoba-domains/shiteki-jinmyaku-e2ee.readback.json');
const OUT_PATH = path.join(ROOT, 'ontology/shiteki-jinmyaku-e2ee/dataset.generated.mts');
const STORE = process.env.YATAVERSE_KOTOBA_DOMAINS_DIR ?? path.join(os.homedir(), '.local/share/yataverse/kotoba-domains');
const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

interface ClassReadback {
  objectType: string;
  columns: number;
  moduleCount: number;
  sqlCount: number;
  moduleSha256: string;
  sqlSha256: string;
  match: boolean;
}

const TABLE_SPECS = [
  {
    objectType: 'MarkingDef',
    prop: 'markingDef',
    iface: 'MarkingDefSqlRow',
    pk: 'markingId',
    columns: ['markingId', 'label', 'dekKeyRefPattern', 'propagatesOnJoin', 'defaultStoragePlane', 'severity', 'description', 'jotai'],
  },
  {
    objectType: 'OspRule',
    prop: 'ospRule',
    iface: 'OspRuleSqlRow',
    pk: 'ospId',
    columns: ['ospId', 'objectType', 'requireOwnerOrDango', 'requiredMarkings', 'failClosed', 'enforcedAt', 'description', 'jotai'],
  },
  {
    objectType: 'PspRule',
    prop: 'pspRule',
    iface: 'PspRuleSqlRow',
    pk: 'pspId',
    columns: ['pspId', 'objectType', 'propertyName', 'requiredMarkings', 'fallbackValue', 'separateDek', 'description', 'jotai'],
  },
  {
    objectType: 'DangoDelegationContract',
    prop: 'dangoDelegationContract',
    iface: 'DangoDelegationSqlRow',
    pk: 'delegationId',
    columns: ['delegationId', 'issuerDid', 'delegateDid', 'grantedMarkings', 'allowedObjectTypes', 'allowedProperties', 'expiresAt', 'revoked', 'revocationNote', 'specRef', 'jotai'],
  },
  {
    objectType: 'KeyCustodyProfile',
    prop: 'keyCustodyProfile',
    iface: 'KeyCustodySqlRow',
    pk: 'custodyId',
    columns: ['custodyId', 'provider', 'deviceKeyAccount', 'doubleWrapRef', 'zeroKeyExport', 'adrRefs', 'repoRef', 'summary', 'jotai'],
  },
  {
    objectType: 'StorageProfile',
    prop: 'storageProfile',
    iface: 'StorageProfileSqlRow',
    pk: 'storageId',
    columns: ['storageId', 'plane', 'formatId', 'repoRef', 'accessPattern', 'encryptionScheme', 'revocationCaveat', 'defaultCustodyId', 'jotai'],
  },
  {
    objectType: 'PrivateContact',
    prop: 'privateContact',
    iface: 'PrivateContactSqlRow',
    pk: 'contactId',
    columns: ['contactId', 'ownerDid', 'dekMarkingId', 'requiredMarkings', 'classification', 'publicJoinRefs', 'encryptedPayloadCid', 'storagePlane', 'jotai'],
  },
  {
    objectType: 'BusinessCardRecord',
    prop: 'businessCardRecord',
    iface: 'BusinessCardSqlRow',
    pk: 'cardId',
    columns: ['cardId', 'contactId', 'exchangeDateIso', 'publicOrgJoinKey', 'pspFieldPolicyIds', 'requiredMarkings', 'wnfsOrPackRef', 'ciphertextSha256', 'jotai'],
  },
  {
    objectType: 'PrivateMeetingNote',
    prop: 'privateMeetingNote',
    iface: 'PrivateMeetingNoteSqlRow',
    pk: 'noteId',
    columns: ['noteId', 'contactId', 'meetingDateIso', 'requiredMarkings', 'summaryCiphertextCid', 'derivedFromIds', 'jotai'],
  },
  {
    objectType: 'PrivateAffiliationLink',
    prop: 'privateAffiliationLink',
    iface: 'PrivateAffiliationLinkSqlRow',
    pk: 'linkId',
    columns: ['linkId', 'contactId', 'targetDomain', 'targetObjectId', 'relationKind', 'requiredMarkings', 'jotai'],
  },
  {
    objectType: 'Mikakunin',
    prop: 'mikakunin',
    iface: 'MikakuninSqlRow',
    pk: 'mikakuninId',
    columns: ['mikakuninId', 'koumoku', 'riyu', 'kanrenIds', 'jotai'],
  },
] as const;

type SqlCell = string | number | boolean | null;

function tsTypeForCol(col: string, rows: Record<string, SqlCell>[]): string {
  const sampleTypes = new Set<string>();
  for (const r of rows) {
    const v = r[col];
    if (v === null) sampleTypes.add('null');
    else if (typeof v === 'boolean') sampleTypes.add('boolean');
    else if (typeof v === 'number') sampleTypes.add('number');
    else sampleTypes.add('string');
  }
  if (sampleTypes.size === 0) return 'string | null';
  return [...sampleTypes].sort().join(' | ');
}

function main() {
  const reg = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const entry = reg.modules?.['shiteki-jinmyaku-e2ee'];
  if (!entry) throw new Error('shiteki-jinmyaku-e2ee is not registered in ontology/kotoba-domains/registry.json');
  const rb = JSON.parse(fs.readFileSync(READBACK_PATH, 'utf8'));
  if (!rb.live || !rb.allMatch || rb.basisCid !== entry.basisCid || rb.receiptCid !== entry.receiptCid) {
    throw new Error('shiteki-jinmyaku-e2ee.readback.json is not a verified live readback matching registry.json');
  }
  if (rb.guards?.r2Used !== false || rb.guards?.storageBackend !== 'backblaze-b2' || rb.guards?.piiExcluded !== true) {
    throw new Error('shiteki-jinmyaku-e2ee readback must be Backblaze B2 only with r2Used=false and piiExcluded=true');
  }

  const carPath = path.join(STORE, `${entry.basisCid}.car`);
  if (!fs.existsSync(carPath)) throw new Error(`missing local snapshot CAR: ${carPath}`);
  const carBytes = new Uint8Array(fs.readFileSync(carPath));
  const snap = verifyOntologySnapshot(carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: entry.basisCid });

  const tableChecksums: Record<string, { columns: readonly string[]; count: number; sha256: string }> = {};
  const data: Record<string, Record<string, SqlCell>[]> = {};
  const interfaces: string[] = [];

  for (const spec of TABLE_SPECS) {
    const rbRow = (rb.classes as ClassReadback[]).find((c) => c.objectType === spec.objectType);
    if (!rbRow || !rbRow.match) throw new Error(`readback missing or mismatched for ${spec.objectType}`);
    const sql = `SELECT ${spec.columns.join(', ')} FROM ${spec.objectType} ORDER BY ${spec.pk}`;
    const result = executeSql(snap, sql, { limits: SQL_LIMITS });
    const rows = (result.rows as Record<string, unknown>[]).map((r) => {
      const out: Record<string, SqlCell> = {};
      for (const col of spec.columns) {
        const val = r[col];
        out[col] = val === undefined ? null : (val as SqlCell);
      }
      return out;
    });
    const sum = tupleChecksum(rows.map((r) => spec.columns.map((c) => r[c] ?? null)));
    if (sum.count !== rbRow.sqlCount || sum.sha256 !== rbRow.sqlSha256) {
      throw new Error(
        `checksum mismatch for ${spec.objectType}: got count=${sum.count} sha=${sum.sha256}, readback count=${rbRow.sqlCount} sha=${rbRow.sqlSha256}`,
      );
    }
    tableChecksums[spec.objectType] = {
      columns: spec.columns,
      count: sum.count,
      sha256: sum.sha256,
    };
    data[spec.prop] = rows;

    const fields = spec.columns.map((c) => `  readonly ${c}: ${tsTypeForCol(c, rows)};`).join('\n');
    interfaces.push(`export interface ${spec.iface} {\n${fields}\n}`);
  }

  const provenance = {
    module: 'shiteki-jinmyaku-e2ee',
    schemaVersion: 'awai.network.shiteki-jinmyaku-e2ee.osdk.v1',
    repo: entry.repo,
    commit: entry.commit,
    path: entry.path,
    sha256: entry.sha256,
    basisCid: entry.basisCid,
    receiptCid: entry.receiptCid,
    readbackAt: rb.at,
    storageBackend: 'backblaze-b2',
    r2Used: false,
    piiExcluded: true,
    caseDataHeld: false,
    syntheticFixturesOnly: true,
    localJoinInClientMemoryOnly: true,
    zeroKeyExport: true,
    fullTextBytesHeld: 0,
    secretBytesHeld: 0,
    filesOrContactsAnyOffice: false,
    revocationCaveat: 'rekey-fresh-root-required',
    counts: entry.counts,
    tableChecksums,
  };

  const dataTypeFields = TABLE_SPECS.map((sp) => `  readonly ${sp.prop}: readonly ${sp.iface}[];`).join('\n');
  const out = `// Generated by scripts/generate-private-twin-data.mts — do not hand-edit.
// Pure browser-safe synthetic fixtures verified against live B2 readback (codex:JUN-1882).
// ZERO real PII, zero real names, zero real business cards, zero real keys, zero node:* imports.

${interfaces.join('\n\n')}

export interface PrivateTwinDataset {
${dataTypeFields}
}

export const PRIVATE_TWIN_PROVENANCE = ${JSON.stringify(provenance, null, 2)} as const;

export const PRIVATE_TWIN_DATA: PrivateTwinDataset = ${JSON.stringify(data, null, 2)};
`;

  if (/\\u[0-9a-fA-F]{4}/.test(out)) {
    throw new Error('generated output must not contain literal unicode escape sequences');
  }
  if (/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\uFFFD]/.test(out)) {
    throw new Error('generated output failed Unicode hygiene check (Hangul or U+FFFD detected)');
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, out, 'utf8');
  const totalRows = Object.values(data).reduce((acc, rows) => acc + rows.length, 0);
  process.stdout.write(
    `generated ${path.relative(ROOT, OUT_PATH)} (${TABLE_SPECS.length} tables, ${totalRows} synthetic rows, all 11 checksums matched)\n`,
  );
}

main();
