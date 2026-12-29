#!/usr/bin/env node
// Generate ontology/keishicho-sosa-twin/dataset.generated.mts from the verified
// local B2 snapshot CAR for keishicho-sosa-twin (codex:JUN-1879).
// Verifies every table's count and tupleChecksum against keishicho-sosa-twin.readback.json
// before writing pure browser-safe TypeScript (zero node:* imports, zero fabricated coords).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeSql } from '../src/ontology-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import { domainSnapshotInput, parseModule, tupleChecksum } from '../src/kotoba-domain-sql.mts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_PATH = path.join(ROOT, 'ontology/kotoba-domains/registry.json');
const READBACK_PATH = path.join(ROOT, 'ontology/kotoba-domains/keishicho-sosa-twin.readback.json');
const OUT_PATH = path.join(ROOT, 'ontology/keishicho-sosa-twin/dataset.generated.mts');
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
    objectType: 'Keisatsusho',
    prop: 'keisatsusho',
    pk: 'stationId',
    columns: ['stationId', 'meisho', 'homenId', 'shozaichiKu', 'address', 'phone', 'url', 'shuttenIds', 'jotai', 'meishoKana'],
  },
  {
    objectType: 'SoshikiBusho',
    prop: 'soshikiBusho',
    pk: 'bushoId',
    columns: ['bushoId', 'meisho', 'meishoEn', 'tier', 'agencyGroup', 'yakuwari', 'acceptsPublicFiling', 'url', 'shuttenIds', 'jotai', 'parentId'],
  },
  {
    objectType: 'TetsuzukiEdge',
    prop: 'tetsuzukiEdge',
    pk: 'edgeId',
    columns: ['edgeId', 'fromId', 'toId', 'edgeKind', 'setsumei', 'legalBasis', 'shuttenIds', 'jotai'],
  },
  {
    objectType: 'JikenBunya',
    prop: 'jikenBunya',
    pk: 'bunyaId',
    columns: ['bunyaId', 'meisho', 'meishoEn', 'setsumei', 'leadBushoIds', 'prosecutorIds', 'legalBasis', 'shuttenIds', 'jotai'],
  },
  {
    objectType: 'Shutten',
    prop: 'shutten',
    pk: 'shuttenId',
    columns: ['shuttenId', 'shiryoMei', 'hakkoKikan', 'url', 'shubetsu', 'kansokuBi', 'jotai', 'joubun', 'kijunBan'],
  },
  {
    objectType: 'Mikakunin',
    prop: 'mikakunin',
    pk: 'mikakuninId',
    columns: ['mikakuninId', 'koumoku', 'riyu', 'kanrenIds', 'shuttenIds', 'jotai'],
  },
  {
    objectType: 'YakuwariShoku',
    prop: 'yakuwariShoku',
    pk: 'shokuId',
    columns: ['shokuId', 'meisho', 'meishoEn', 'bushoId', 'appointedById', 'consentOrApprovalId', 'statutoryBasis', 'termSummary', 'powerCategory', 'shuttenIds', 'jotai'],
  },
  {
    objectType: 'KengenLink',
    prop: 'kengenLink',
    pk: 'kengenId',
    columns: ['kengenId', 'fromId', 'toId', 'powerKind', 'strength', 'statutoryBasis', 'reversibility', 'feedbackDelayTier', 'setsumei', 'shuttenIds', 'jotai'],
  },
  {
    objectType: 'MadoguchiDenwa',
    prop: 'madoguchiDenwa',
    pk: 'denwaId',
    columns: ['denwaId', 'bushoId', 'meisho', 'phone', 'hoursSummary', 'purpose', 'url', 'shuttenIds', 'jotai'],
  },
  {
    objectType: 'ReorgSnapshot',
    prop: 'reorgSnapshot',
    pk: 'reorgId',
    columns: ['reorgId', 'meisho', 'legalInstrument', 'effectiveDate', 'beforeSummary', 'afterSummary', 'bureauCountDelta', 'unitCountDelta', 'hopDelta', 'concentrationShift', 'observedEffects', 'hypothesisEffects', 'affectedBushoIds', 'shuttenIds', 'jotai'],
  },
] as const;

function main() {
  const reg = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const entry = reg.modules?.['keishicho-sosa-twin'];
  if (!entry) throw new Error('keishicho-sosa-twin is not registered in ontology/kotoba-domains/registry.json');
  const rb = JSON.parse(fs.readFileSync(READBACK_PATH, 'utf8'));
  if (!rb.live || !rb.allMatch || rb.basisCid !== entry.basisCid || rb.receiptCid !== entry.receiptCid) {
    throw new Error('keishicho-sosa-twin.readback.json is not a verified live readback matching registry.json');
  }
  if (rb.guards?.r2Used !== false || rb.guards?.storageBackend !== 'backblaze-b2') {
    throw new Error('keishicho-sosa-twin readback must be Backblaze B2 only with r2Used=false');
  }

  const carPath = path.join(STORE, `${entry.basisCid}.car`);
  if (!fs.existsSync(carPath)) throw new Error(`missing local snapshot CAR: ${carPath}`);
  const carBytes = new Uint8Array(fs.readFileSync(carPath));
  const snap = verifyOntologySnapshot(carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: entry.basisCid });

  const apexIdx = process.argv.indexOf('--apex');
  const apexDir = apexIdx >= 0 ? process.argv[apexIdx + 1] : '/Users/junkawasaki/github/network-awai/network-awai-apex';
  if (!apexDir) throw new Error('--apex DIR required to confirm declared column order');
  const moduleText = execFileSync('git', ['-C', apexDir, 'show', `${entry.commit}:${entry.path}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const { objectTypes } = domainSnapshotInput(parseModule(moduleText), {
    repo: entry.repo,
    commit: entry.commit,
    path: entry.path,
    sha256: entry.sha256,
  });

  const dataOut: Record<string, Record<string, unknown>[]> = {};
  const checksumsOut: Record<string, { count: number; sha256: string; columns: string[] }> = {};

  for (const spec of TABLE_SPECS) {
    const rbRow = (rb.classes as ClassReadback[]).find((c) => c.objectType === spec.objectType);
    if (!rbRow || !rbRow.match) throw new Error(`readback missing or mismatched for ${spec.objectType}`);
    const ot = objectTypes.find((o) => o.id === spec.objectType);
    if (!ot) throw new Error(`module missing class ${spec.objectType}`);
    // Preserve the exact declared property order used by kotoba-domains readback tupleChecksum.
    const cols = Object.keys(ot.attributes);
    if (cols.length !== rbRow.columns) {
      throw new Error(`column count mismatch for ${spec.objectType}: snapshot=${cols.length}, readback=${rbRow.columns}`);
    }
    const sql = `SELECT ${cols.join(', ')} FROM ${spec.objectType} ORDER BY ${spec.pk}`;
    const res = executeSql(snap, sql, { limits: SQL_LIMITS }) as { columns: string[]; rows: Record<string, unknown>[] };
    const normalizedRows = res.rows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const col of cols) {
        out[col] = row[col] === undefined ? null : row[col];
      }
      return out;
    });
    const sum = tupleChecksum(normalizedRows.map((row) => cols.map((c) => row[c] ?? null)));
    if (sum.count !== rbRow.sqlCount || sum.sha256 !== rbRow.sqlSha256) {
      throw new Error(`checksum mismatch for ${spec.objectType}: got ${sum.count}/${sum.sha256}, readback has ${rbRow.sqlCount}/${rbRow.sqlSha256}`);
    }
    dataOut[spec.prop] = normalizedRows;
    checksumsOut[spec.objectType] = { count: sum.count, sha256: sum.sha256, columns: cols };
  }

  const provenance = {
    schemaVersion: 'awai.network.keishicho-sosa-twin.osdk.v2',
    module: 'keishicho-sosa-twin',
    repo: entry.repo,
    commit: entry.commit,
    path: entry.path,
    sourceSha256: entry.sha256,
    basisCid: entry.basisCid,
    receiptCid: entry.receiptCid,
    readbackAt: rb.at,
    liveVerified: true,
    storageBackend: 'backblaze-b2',
    r2Used: false,
    piiExcluded: true,
    caseDataHeld: false,
    fullTextBytesHeld: 0,
    secretBytesHeld: 0,
    filesOrContactsAnyOffice: false,
    privatePersonRequestsMlaDirectly: false,
    nonLegalAdvice: true,
    proposalOnly: true,
    counts: {
      Keisatsusho: checksumsOut.Keisatsusho.count,
      SoshikiBusho: checksumsOut.SoshikiBusho.count,
      TetsuzukiEdge: checksumsOut.TetsuzukiEdge.count,
      JikenBunya: checksumsOut.JikenBunya.count,
      Shutten: checksumsOut.Shutten.count,
      Mikakunin: checksumsOut.Mikakunin.count,
      YakuwariShoku: checksumsOut.YakuwariShoku.count,
      KengenLink: checksumsOut.KengenLink.count,
      MadoguchiDenwa: checksumsOut.MadoguchiDenwa.count,
      ReorgSnapshot: checksumsOut.ReorgSnapshot.count,
      instances: entry.counts.instances,
    },
    tableChecksums: checksumsOut,
  };

  const rawText = `// Generated by scripts/generate-keishicho-twin-data.mts from verified B2 snapshot ${entry.basisCid}.
// Do not hand-edit. Zero node:* imports, zero PII, zero fabricated coordinates.

export interface KeishichoStationRow {
  readonly stationId: string;
  readonly meisho: string;
  readonly homenId: string;
  readonly shozaichiKu: string;
  readonly address: string;
  readonly phone: string;
  readonly url: string;
  readonly shuttenIds: string;
  readonly jotai: string;
  readonly meishoKana: string | null;
}

export interface KeishichoBushoRow {
  readonly bushoId: string;
  readonly meisho: string;
  readonly meishoEn: string;
  readonly tier: string;
  readonly agencyGroup: string;
  readonly yakuwari: string;
  readonly acceptsPublicFiling: string | boolean;
  readonly url: string;
  readonly shuttenIds: string;
  readonly jotai: string;
  readonly parentId: string | null;
}

export interface KeishichoEdgeRow {
  readonly edgeId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly edgeKind: string;
  readonly setsumei: string;
  readonly legalBasis: string;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoBunyaRow {
  readonly bunyaId: string;
  readonly meisho: string;
  readonly meishoEn: string;
  readonly setsumei: string;
  readonly leadBushoIds: string;
  readonly prosecutorIds: string | null;
  readonly legalBasis: string;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoShuttenRow {
  readonly shuttenId: string;
  readonly shiryoMei: string;
  readonly hakkoKikan: string;
  readonly url: string;
  readonly shubetsu: string;
  readonly kansokuBi: string;
  readonly jotai: string;
  readonly joubun: string | null;
  readonly kijunBan: string | null;
}

export interface KeishichoMikakuninRow {
  readonly mikakuninId: string;
  readonly koumoku: string;
  readonly riyu: string;
  readonly kanrenIds: string;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoYakuwariShokuRow {
  readonly shokuId: string;
  readonly meisho: string;
  readonly meishoEn: string;
  readonly bushoId: string;
  readonly appointedById: string;
  readonly consentOrApprovalId: string | null;
  readonly statutoryBasis: string;
  readonly termSummary: string;
  readonly powerCategory: string;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoKengenLinkRow {
  readonly kengenId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly powerKind: string;
  readonly strength: string;
  readonly statutoryBasis: string;
  readonly reversibility: string;
  readonly feedbackDelayTier: string;
  readonly setsumei: string | null;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoMadoguchiDenwaRow {
  readonly denwaId: string;
  readonly bushoId: string;
  readonly meisho: string;
  readonly phone: string;
  readonly hoursSummary: string;
  readonly purpose: string;
  readonly url: string;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoReorgSnapshotRow {
  readonly reorgId: string;
  readonly meisho: string;
  readonly legalInstrument: string;
  readonly effectiveDate: string;
  readonly beforeSummary: string;
  readonly afterSummary: string;
  readonly bureauCountDelta: string | number;
  readonly unitCountDelta: string | number;
  readonly hopDelta: string | number;
  readonly concentrationShift: string;
  readonly observedEffects: string;
  readonly hypothesisEffects: string;
  readonly affectedBushoIds: string;
  readonly shuttenIds: string;
  readonly jotai: string;
}

export interface KeishichoTwinDataset {
  readonly keisatsusho: readonly KeishichoStationRow[];
  readonly soshikiBusho: readonly KeishichoBushoRow[];
  readonly tetsuzukiEdge: readonly KeishichoEdgeRow[];
  readonly jikenBunya: readonly KeishichoBunyaRow[];
  readonly shutten: readonly KeishichoShuttenRow[];
  readonly mikakunin: readonly KeishichoMikakuninRow[];
  readonly yakuwariShoku: readonly KeishichoYakuwariShokuRow[];
  readonly kengenLink: readonly KeishichoKengenLinkRow[];
  readonly madoguchiDenwa: readonly KeishichoMadoguchiDenwaRow[];
  readonly reorgSnapshot: readonly KeishichoReorgSnapshotRow[];
}

export const KEISHICHO_TWIN_PROVENANCE = ${JSON.stringify(provenance, null, 2)} as const;

export type KeishichoTwinProvenance = typeof KEISHICHO_TWIN_PROVENANCE;

export const KEISHICHO_TWIN_DATA: KeishichoTwinDataset = ${JSON.stringify(dataOut, null, 2)};
`;

  // Guard: refuse literal \uXXXX escapes in emitted module.
  if (/\\u[0-9a-fA-F]{4}/.test(rawText)) {
    throw new Error('generated dataset unexpectedly contains literal unicode escape');
  }
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, rawText, 'utf8');
  process.stdout.write(JSON.stringify({ out: path.relative(ROOT, OUT_PATH), bytes: Buffer.byteLength(rawText, 'utf8'), basisCid: entry.basisCid, counts: provenance.counts }) + '\n');
}

main();
