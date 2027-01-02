#!/usr/bin/env node
// Synthetic population live-load CLI (AWAI-5056 Wave 3).
//
//   node scripts/synthetic-population.mts load [--execute]
//       Build the pinned ontology snapshot from src/synthetic-population-values.json
//       (export of the merged apex Waves 1-2 values; source epoch bafyreih23x...).
//       Without --execute: local only (basis CID, stats, reconciliation vs export).
//       With --execute: also PUTs the snapshot CAR to https://yataverse.com via the
//       repo client (putCar: import + per-block readback verification, CACAO auth
//       from ~/.config/yataverse, same wiring as src/cli.mts).
//   node scripts/synthetic-population.mts sql "<SELECT ...>" [--cid CID] [--local]
//       Run read-only Ontology SQL. Default: live POST https://yataverse.com/ontology/sql
//       against the pinned snapshot CID (built locally if --cid omitted).
//       --local: executeSql over the locally built snapshot (offline).
//   node scripts/synthetic-population.mts verify [--cid CID] [--write-receipt]
//       Live-readback reconciliation: count / distinct rid / suppressed / sum queries
//       plus the JP population time series, compared against the Wave 2 receipt
//       expectations (140 rows, 140 distinct rids, apex sums). Optionally writes
//       ontology/synthetic-population/readback-receipt.json.
//
// Rollback: snapshots are content-addressed; the Wave 2 epoch blocks are untouched.
// Rolling back is simply ceasing to reference the new basis CID.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { loadKey } from '../src/admin.mts';
import { makeClient } from '../src/client.mts';
import { executeSql } from '../src/ontology-sql.mts';
import {
  buildSyntheticSnapshot, expectedReconciliation, loadValuesExport, SOURCE_EPOCH_CID,
} from '../src/synthetic-population.mts';

const here = path.dirname(fileURLToPath(import.meta.url));
const RECEIPT_PATH = path.join(here, '../ontology/synthetic-population/readback-receipt.json');
const LIVE_SQL_URL = 'https://yataverse.com/ontology/sql';

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (['execute', 'local', 'write-receipt', 'json'].includes(k)) flags[k] = true;
      else flags[k] = argv[++i] ?? '';
    } else pos.push(a);
  }
  return { pos, flags };
}

function makeLiveClient() {
  const cfg = loadConfig();
  const cacaoDeps = cfg.authMode === 'cacao' ? { cacaoKey: loadKey() } : {};
  return makeClient(cfg, { authorize: makeAuthorizer(cfg, cacaoDeps) });
}

async function liveSql(cid: string, query: string): Promise<Record<string, any>> {
  const res = await fetch(LIVE_SQL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ basisCid: cid, query }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await res.json().catch(() => null) as Record<string, any> | null;
  if (res.status !== 200) {
    throw Error(`live SQL HTTP ${res.status}: ${JSON.stringify(body)?.slice(0, 500)} (query: ${query})`);
  }
  // Live endpoint wraps the operation result: { ok, operation, result: { columns, rows, ... } }.
  const result = (body as Record<string, any> | null)?.result;
  return (result && typeof result === 'object' ? result : body) ?? {};
}

const QUERIES = {
  count: 'SELECT COUNT(*) AS n FROM SyntheticAggregate',
  distinctRids: 'SELECT COUNT(DISTINCT aggregateRid) AS n FROM SyntheticAggregate',
  suppressed: 'SELECT COUNT(*) AS n FROM SyntheticAggregate WHERE suppressedSmallCell = true',
  sum: 'SELECT SUM(value) AS s FROM SyntheticAggregate',
  indicators: 'SELECT COUNT(*) AS n FROM PublicIndicator',
  jpPopulationSeries:
    "SELECT timeBucket, value FROM SyntheticAggregate WHERE indicatorId = 'demo.population-total' AND geoKey = 'JP' AND cohortKey = 'all' ORDER BY timeBucket",
} as const;

function num(row: Record<string, any> | undefined, key: string): number {
  const v = row?.[key];
  return typeof v === 'number' ? v : Number(v ?? 0);
}

async function verify(cid: string, flags: Record<string, string | boolean>, expOverride?: ReturnType<typeof loadValuesExport>) {
  const exp = expOverride ?? loadValuesExport();
  const expected = expectedReconciliation(exp);
  const sourceByBucket = new Map(
    exp.values.filter((v) => v.indicatorId === 'demo.population-total' && v.geoKey === 'JP' && v.cohortKey === 'all')
      .map((v) => [v.timeBucket, v.value]),
  );
  const run = async (q: string) => (flags.local
    ? executeSql(buildSyntheticSnapshot(exp), q, {})
    : liveSql(cid, q));
  const countRes = await run(QUERIES.count) as Record<string, any>;
  const ridsRes = await run(QUERIES.distinctRids) as Record<string, any>;
  const supRes = await run(QUERIES.suppressed) as Record<string, any>;
  const sumRes = await run(QUERIES.sum) as Record<string, any>;
  const indRes = await run(QUERIES.indicators) as Record<string, any>;
  const seriesRes = await run(QUERIES.jpPopulationSeries) as Record<string, any>;
  const rows = (countRes.rows ?? []) as Array<Record<string, any>>;
  const seriesRows = (seriesRes.rows ?? []) as Array<Record<string, any>>;
  const seriesOk = seriesRows.length === sourceByBucket.size
    && seriesRows.every((r) => sourceByBucket.get(String(r.timeBucket ?? r.timebucket)) === Number(r.value));
  const liveSum = num((sumRes.rows ?? [])[0] as Record<string, any> | undefined, 's');
  const result = {
    schema: 'yataverse.synthetic-population.readback/v1',
    scope: 'codex:AWAI-5056',
    basisCid: cid,
    sourceEpochCid: SOURCE_EPOCH_CID,
    mode: flags.local ? 'local-snapshot' : 'live-endpoint',
    endpoint: flags.local ? null : LIVE_SQL_URL,
    expected: { aggregates: expected.values, distinctRids: expected.values, suppressed: expected.suppressed, indicators: expected.indicators, liveSum: expected.liveSum },
    readback: {
      aggregates: num(rows[0], 'n'),
      distinctRids: num(((ridsRes.rows ?? [])[0] as Record<string, any> | undefined), 'n'),
      suppressed: num(((supRes.rows ?? [])[0] as Record<string, any> | undefined), 'n'),
      indicators: num(((indRes.rows ?? [])[0] as Record<string, any> | undefined), 'n'),
    },
    sum: { live: liveSum, expected: expected.liveSum, absDiff: Math.abs(liveSum - expected.liveSum) },
    jpPopulationSeries: { rows: seriesRows.map((r) => ({ timeBucket: String(r.timeBucket ?? r.timebucket), value: Number(r.value) })), matchesSource: seriesOk },
    recordedAt: new Date().toISOString(),
  };
  const ok = result.readback.aggregates === expected.values
    && result.readback.distinctRids === expected.values
    && result.readback.suppressed === expected.suppressed
    && result.readback.indicators === expected.indicators
    && result.sum.absDiff <= Math.max(1, Math.abs(expected.liveSum) * 1e-9)
    && seriesOk;
  const receipt = { ...result, decision: ok ? 'reconciled' : 'mismatch' };
  if (flags['write-receipt']) {
    const dest = typeof flags.receipt === 'string' ? path.resolve(flags.receipt) : RECEIPT_PATH;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, `${JSON.stringify(receipt, null, 2)}\n`);
    console.error(`wrote ${dest}`);
  }
  console.log(JSON.stringify(receipt, null, 2));
  if (!ok) process.exitCode = 1;
  return receipt;
}

// Wave 5: the worker expansion limit (50k quads / 24MB stored+expanded) rejects the
// single 3536-value basis (100,941 quads). Load contiguous value shards instead;
// each shard carries all PublicIndicator facts plus its value slice.
const SHARD_MAX_VALUES = 600;
function shardsOf(exp: ReturnType<typeof loadValuesExport>): Array<ReturnType<typeof loadValuesExport>> {
  const shards: Array<ReturnType<typeof loadValuesExport>> = [];
  for (let i = 0; i < exp.values.length; i += SHARD_MAX_VALUES) {
    shards.push({ ...exp, values: exp.values.slice(i, i + SHARD_MAX_VALUES) });
  }
  return shards.length > 0 ? shards : [exp];
}

async function loadShards(flags: Record<string, string | boolean>) {
  const exp = loadValuesExport();
  const shards = shardsOf(exp);
  const out: Array<Record<string, unknown>> = [];
  for (const [i, shardExp] of shards.entries()) {
    const snap = buildSyntheticSnapshot(shardExp);
    const entry: Record<string, unknown> = {
      shard: i, basisCid: snap.basisCid, stats: snap.stats, blocks: snap.blockList.length,
      expected: expectedReconciliation(shardExp),
    };
    if (flags.execute) {
      const client = makeLiveClient();
      const put = await client.putCar(snap.carBytes, {});
      entry.putCar = { roots: put.roots, blocks: put.blocks, verified: put.verified };
    }
    out.push(entry);
  }
  console.log(JSON.stringify({ shards: out }, null, 2));
}

async function verifyShards(flags: Record<string, string | boolean>) {
  const exp = loadValuesExport();
  const shards = shardsOf(exp);
  const results = [];
  for (const [i, shardExp] of shards.entries()) {
    const snap = buildSyntheticSnapshot(shardExp);
    results.push(await verify(snap.basisCid, flags, shardExp));
    void i;
  }
  const allOk = results.every((r) => r.decision === 'reconciled');
  console.log(JSON.stringify({ shardDecisions: results.map((r) => r.decision), decision: allOk ? 'reconciled' : 'mismatch' }, null, 2));
  if (!allOk) process.exitCode = 1;
}

async function main(argv: string[]) {
  const { pos, flags } = parse(argv);
  const [cmd, ...rest] = pos;
  const exp = loadValuesExport();
  const snap = buildSyntheticSnapshot(exp);
  if (cmd === 'load') {
    console.log(JSON.stringify({
      basisCid: snap.basisCid, stats: snap.stats, blocks: snap.blockList.length,
      expected: expectedReconciliation(exp),
    }, null, 2));
    if (flags.execute) {
      const client = makeLiveClient();
      const put = await client.putCar(snap.carBytes, {});
      console.log(JSON.stringify({ putCar: { roots: put.roots, blocks: put.blocks, verified: put.verified } }, null, 2));
    }
    return 0;
  }
  if (cmd === 'sql') {
    const query = rest.join(' ');
    if (!query) throw Error('sql requires a query argument');
    if (flags.local) {
      console.log(JSON.stringify(executeSql(snap, query, {}), null, 2));
    } else {
      console.log(JSON.stringify(await liveSql(String(flags.cid ?? snap.basisCid), query), null, 2));
    }
    return 0;
  }
  if (cmd === 'load-shards') { await loadShards(flags); return process.exitCode ?? 0; }
  if (cmd === 'verify-shards') { await verifyShards(flags); return process.exitCode ?? 0; }
  if (cmd === 'verify') {
    await verify(String(flags.cid ?? snap.basisCid), flags);
    return process.exitCode ?? 0;
  }
  console.error('usage: synthetic-population.mts load [--execute] | load-shards [--execute] | sql "<SELECT>" [--cid CID] [--local] | verify [--cid CID] [--local] [--write-receipt] | verify-shards [--local]');
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(e instanceof Error ? e.stack ?? e.message : String(e));
    process.exitCode = 1;
  });
}
