#!/usr/bin/env node
/**
 * Build and publish the standard-vocabulary SQL snapshot from apex's generated
 * canonical coverage registry (codex:standard-vocab-100).
 *
 * Usage:
 *   node scripts/standard-vocab.mts --mode validate-only --apex ../network-awai-apex
 *   node scripts/standard-vocab.mts --mode validate-and-execute --apex ../network-awai-apex --target https://yataverse.com
 *   node scripts/standard-vocab.mts --check-live --cid CID --query "SELECT ..."
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  buildStandardVocabularySnapshots,
  executeStandardVocabularySql,
  loadStandardVocabulary,
  standardVocabularyLiveQueries,
  standardVocabularyReceipt,
} from '../src/standard-vocab-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { parseCar } from '../src/car.mts';
import { SekaiStore } from '../src/sekai.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RECEIPT_PATH = join(ROOT, 'ontology/evidence/standard-vocabulary-sql-receipt.json');
const TARGET = 'https://yataverse.com';

function arg(name: string): string | undefined { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; }
function flag(name: string): boolean { return process.argv.includes(name); }

async function liveSql(cid: string, query: string): Promise<{ status: number; rowCount: number; scalarCount: number | null; rows: Record<string, unknown>[] }> {
  const res = await fetch(`${TARGET}/ontology/sql`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ cid, query }), signal: AbortSignal.timeout(90_000),
  });
  const body = await res.json().catch(() => null) as { result?: { rows?: Record<string, unknown>[] }; rows?: Record<string, unknown>[] } | null;
  const rows = body?.result?.rows ?? body?.rows ?? [];
  const first = rows[0];
  const scalar = first && typeof first.n === 'number' ? first.n : null;
  return { status: res.status, rowCount: rows.length, scalarCount: scalar, rows };
}

async function main(): Promise<void> {
  const cid = arg('--cid');
  const query = arg('--query');
  if (flag('--check-live')) {
    if (!cid || !query) throw new Error('--check-live requires --cid and --query');
    const r = await liveSql(cid, query);
    console.log(JSON.stringify({ cid, status: r.status, rowCount: r.rowCount, rows: r.rows.slice(0, 10) }, null, 2));
    if (r.status !== 200 || r.rowCount === 0) process.exitCode = 1;
    return;
  }
  const apex = resolve(arg('--apex') ?? join(ROOT, '../network-awai-apex'));
  const mode = arg('--mode') ?? 'validate-only';
  const input = loadStandardVocabulary(apex, process.env.STANDARD_VOCAB_ITONAMI_ROOT);
  if (flag('--refresh-receipt')) {
    const existing = JSON.parse(readFileSync(RECEIPT_PATH, 'utf8')) as {
      snapshots: Record<string, { basisCid: string; facts: number; rowCount: number }>;
      live: Array<{ name: string; basisCid: string; query: string; status: number; rowCount: number; scalarCount: number | null; rows?: Record<string, unknown>[] }>;
      codebookCounts: Record<string, number>; reportCount: number; standardReportCount: number; observedAt: string;
    };
    const receipt = standardVocabularyReceipt(input, existing.snapshots, existing.live, existing.codebookCounts, existing.reportCount, existing.standardReportCount, existing.observedAt);
    writeFileSync(RECEIPT_PATH, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ ok: receipt.ok, refreshed: RECEIPT_PATH, rows: receipt.rows }, null, 2));
    if (!receipt.ok) process.exitCode = 1;
    return;
  }
  const snapshots = buildStandardVocabularySnapshots(input);
  const store = new SekaiStore();
  for (const [name, s] of Object.entries(snapshots)) store.putCar(s.basisCid, s.carBytes);
  const local = Object.entries(snapshots).map(([name, s]) => ({
    name, basisCid: s.basisCid, facts: s.facts, rowCount: s.rowCount,
    sql: name === 'standard-families-00' ? executeStandardVocabularySql(verifyOntologySnapshot(s.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: s.basisCid }), 'SELECT COUNT(*) AS n FROM StandardFamily') : null,
  }));
  if (mode === 'validate-only') {
    console.log(JSON.stringify({ ok: true, mode, sourceSha256: input.sourceSha256, local }, null, 2));
    return;
  }
  if (mode !== 'validate-and-execute') throw new Error(`unsupported mode ${mode}`);
  for (const [name, s] of Object.entries(snapshots)) {
    const path = store.carPath(s.basisCid);
    const blocks = parseCar(new Uint8Array(readFileSync(path))).blocks.map((b) => b.cid);
    const present = await Promise.all(blocks.map((b) => fetch(`${TARGET}/ipfs/${b}`, { method: 'HEAD', signal: AbortSignal.timeout(30_000) }).then((r) => r.status === 200).catch(() => false)));
    if (!present.every(Boolean)) {
      const r = spawnSync(process.execPath, [join(ROOT, 'bin/yataverse.mts'), 'car-put', path], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      if (r.status !== 0) throw new Error(`standard-vocab: car-put ${name} failed: ${(r.stderr || r.stdout).trim().slice(0, 500)}`);
    }
    process.stdout.write(`published ${name} ${s.basisCid}\n`);
  }
  const live: Array<{ name: string; basisCid: string; query: string; status: number; rowCount: number; scalarCount: number | null; rows?: Record<string, unknown>[] }> = [];
  let reportCount = 0;
  let standardReportCount = 0;
  const codebookCounts: Record<string, number> = {};
  for (const q of standardVocabularyLiveQueries(Object.keys(snapshots))) {
    const basisCid = snapshots[q.name].basisCid;
    const r = await liveSql(basisCid, q.query);
    live.push({ name: q.name, basisCid, query: q.query, status: r.status, rowCount: r.rowCount, scalarCount: r.scalarCount, rows: r.rows });
    if (q.name.startsWith('standard-reports-') && q.query.includes('COUNT(*)')) {
      if (q.query.includes('WHERE maturity')) standardReportCount += r.scalarCount ?? 0;
      else reportCount += r.scalarCount ?? 0;
    }
    if (q.name.startsWith('standard-codebooks-') && q.query.includes('GROUP BY')) {
      for (const row of r.rows) {
        const id = String(row.schemeId ?? '');
        codebookCounts[id] = (codebookCounts[id] ?? 0) + Number(row.n ?? 0);
      }
    }
  }
  const reportSnapshots = Object.fromEntries(Object.entries(snapshots).map(([k, v]) => [k, { basisCid: v.basisCid, facts: v.facts, rowCount: v.rowCount }]));
  const receipt = standardVocabularyReceipt(input, reportSnapshots, live, codebookCounts, reportCount, standardReportCount, new Date().toISOString());
  mkdirSync(dirname(RECEIPT_PATH), { recursive: true });
  writeFileSync(RECEIPT_PATH, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ ok: receipt.ok, receipt: RECEIPT_PATH, snapshots: reportSnapshots, live: live.length, reportCount, standardReportCount, codebookSchemes: Object.keys(codebookCounts).length, codebookRows: Object.values(codebookCounts).reduce((a, b) => a + b, 0) }, null, 2));
  if (!receipt.ok) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { process.stderr.write(`standard-vocab: ${e?.stack ?? e}\n`); process.exit(1); });
}
