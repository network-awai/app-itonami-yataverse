#!/usr/bin/env node
/**
 * AWAI-4614 / AWAI-4502: comprehensive live benchmark for the 955-shard
 * partitioned inverted index behind
 *   POST https://yataverse.com/ontology/v2/index-lookup/<rootPackCid>
 *
 * Strictly read-only. Zero .sh / zero .mjs. Every row in results.jsonl is
 * measured from a real live HTTP response in this run. Keys are taken from
 * this repository's own evidence and tests (deterministic corpus keys are
 * labelled as such). NoMo superlatives: AWAI-18 requires published
 * benchmarks to carry reproduction steps, raw data, and hashes, and to
 * limit comparative language to published numeric values.
 *
 * Usage:
 *   node scripts/bench-inverted-index-partitioned.mts [--reps N] [--out DIR]
 *
 * Outputs (under --out, default docs/evidence/inverted-index-partitioned-bench-20261221):
 *   results.jsonl  one JSON object per measured HTTP request
 *   summary.json   per-case min/p50/p95/max latencies and status counts
 *   README.md      method, reproduction command, tables, SHA-256 of results.jsonl
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT_PACK_CID = 'bafkreidk7mkwhtkmhrj7w7o3iug6usglwcpor2a4lwi7y4krhejj3yvmbm';
const BASE_URL = 'https://yataverse.com';
const LOOKUP_PATH = '/ontology/v2/index-lookup/' + ROOT_PACK_CID;
const REQUEST_TIMEOUT_MS = 30000;

const args = process.argv.slice(2);
function argValue(flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const REPS = Math.max(1, Number.parseInt(argValue('--reps', '5'), 10) || 5);
const OUT_DIR = path.resolve(process.cwd(), argValue('--out', 'docs/evidence/inverted-index-partitioned-bench-20261221'));

// Real keys from repository evidence/tests. The lei below is the live-probe
// key from the AWAI-4614 brief (verified 200 with one match before this run).
const KNOWN_LEI = 'lei:9845009866e57e99d910';
const KNOWN_KEYS = [
  KNOWN_LEI,
  'lei:21380076yxf6kfrjmp45',
  'lei:529900T8BM49AURSDO55',
  'jcn:1000012160153',
  'jcn:1180301018771',
  'jcn:7010401045660',
  'jcn:9130001018995',
  'jcn:7010001008844',
  'sanction:SDN-777',
  'sanction:SDN-42',
  'sanction:ofac-sdn:36',
  'tok:toyota',
  'asn:15169',
  'cikp:placeholder-absent',
];

// Deterministic synthetic keys. The partitioned-index test corpus uses
// lei:<mulberry-style hex><base36> keys; these are derived the same way so
// the batch/prefix cases exercise the same key shape as the fixture corpus.
// They are labelled synthetic in every result row.
function syntheticLeiKeys(count, offset = 0) {
  const keys = [];
  for (let i = offset; i < offset + count; i++) {
    const hex = (Math.imul(i + 11, 0x9e3779b1) >>> 0).toString(16).padStart(8, '0');
    keys.push('lei:' + hex + i.toString(36));
  }
  return keys;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))];
  return {
    n: sorted.length,
    minMs: sorted[0],
    p50Ms: pick(0.5),
    p95Ms: pick(0.95),
    maxMs: sorted[sorted.length - 1],
  };
}

async function measuredRequest(caseName, spec, rows) {
  const url = BASE_URL + (spec.path ?? LOOKUP_PATH);
  const started = performance.now();
  let status = 0;
  let headers = {};
  let bodyText = '';
  let error = null;
  try {
    const init = { method: spec.method ?? 'POST', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
    if (spec.body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body);
    }
    const res = await fetch(url, init);
    status = res.status;
    for (const [k, v] of res.headers.entries()) headers[k] = v;
    bodyText = await res.text();
  } catch (err) {
    error = String(err && err.name ? err.name + ': ' + err.message : err);
  }
  const elapsedMs = Math.round((performance.now() - started) * 1000) / 1000;
  let parsed = null;
  try { parsed = bodyText ? JSON.parse(bodyText) : null; } catch { parsed = null; }
  const telemetry = parsed && typeof parsed === 'object' ? parsed.telemetry : null;
  const row = {
    case: caseName,
    url,
    method: spec.method ?? 'POST',
    requestKeys: Array.isArray(spec.body?.keys) ? spec.body.keys.length : null,
    requestPrefix: typeof spec.body?.prefix === 'string' ? spec.body.prefix : null,
    requestLimit: spec.body?.limit ?? null,
    synthetic: Boolean(spec.synthetic),
    httpStatus: status,
    latencyMs: elapsedMs,
    partitionsQueried: parsed?.partitionsQueried ?? null,
    partitionCount: parsed?.partitionCount ?? null,
    totalMatches: parsed?.totalMatches ?? null,
    truncated: parsed?.truncated ?? null,
    rangeRequests: telemetry?.rangeRequests ?? (headers['yataverse-b2-range-requests'] ? Number(headers['yataverse-b2-range-requests']) : null),
    bytesRead: telemetry?.bytesRead ?? null,
    edgeCacheHits: telemetry?.edgeCacheHits ?? (headers['yataverse-edge-cache-hits'] ? Number(headers['yataverse-edge-cache-hits']) : null),
    edgeCacheMisses: telemetry?.edgeCacheMisses ?? null,
    cacheHits: telemetry?.cacheHits ?? null,
    serverElapsedMs: telemetry?.elapsedMs ?? null,
    errorCode: parsed?.error ?? null,
    errorDetail: typeof parsed?.detail === 'string' ? parsed.detail.slice(0, 200) : null,
    fetchError: error,
    cfRay: headers['cf-ray'] ?? null,
    cfCacheStatus: headers['cf-cache-status'] ?? null,
    at: new Date().toISOString(),
  };
  rows.push(row);
  return row;
}

async function runCase(name, spec, reps, rows) {
  const latencies = [];
  const statuses = [];
  for (let i = 0; i < reps; i++) {
    const row = await measuredRequest(name, spec, rows);
    latencies.push(row.latencyMs);
    statuses.push(row.httpStatus);
    // Brief pause so consecutive reps are not all served from one warm burst.
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { case: name, ...stats(latencies), statuses };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rows = [];
  const summaries = [];
  const startedAt = new Date().toISOString();

  // 1. Single-key lookups across distinct key families (partitions).
  for (const key of KNOWN_KEYS) {
    summaries.push(await runCase('single:' + key, { body: { keys: [key] } }, REPS, rows));
  }
  summaries.push(await runCase('single:synthetic-fixture-key', { body: { keys: [syntheticLeiKeys(1)[0]] }, synthetic: true }, REPS, rows));

  // 2. Multi-key batches spanning partitions: 4, 16, 32 keys.
  const batch4 = [...KNOWN_KEYS.slice(0, 4)];
  const batch16 = [...KNOWN_KEYS, ...syntheticLeiKeys(2, 1000)];
  const batch32 = [...KNOWN_KEYS, ...syntheticLeiKeys(18, 2000)];
  summaries.push(await runCase('batch:4-known', { body: { keys: batch4 } }, REPS, rows));
  summaries.push(await runCase('batch:16-mixed', { body: { keys: batch16 } }, REPS, rows));
  summaries.push(await runCase('batch:32-mixed', { body: { keys: batch32 } }, REPS, rows));
  summaries.push(await runCase('batch:32-synthetic', { body: { keys: syntheticLeiKeys(32, 3000) }, synthetic: true }, REPS, rows));

  // 3. Prefix scans at small / medium limits (walked in partition order).
  for (const limit of [5, 20, 100]) {
    summaries.push(await runCase('prefix:lei:limit-' + limit, { body: { prefix: 'lei:', limit } }, REPS, rows));
  }
  summaries.push(await runCase('prefix:jcn:limit-20', { body: { prefix: 'jcn:', limit: 20 } }, REPS, rows));
  summaries.push(await runCase('prefix:tok:limit-20', { body: { prefix: 'tok:', limit: 20 } }, REPS, rows));

  // 4. Boundary and negative cases (each once; rejection must be fail-closed).
  const negatives = [
    ['negative:absent-key', { body: { keys: ['lei:00000000000000000000-absent-4614'] } }],
    ['negative:empty-keys', { body: { keys: [] } }],
    ['negative:missing-keys-and-prefix', { body: {} }],
    ['negative:keys-and-prefix', { body: { keys: [KNOWN_LEI], prefix: 'lei:' } }],
    ['negative:limit-zero', { body: { keys: [KNOWN_LEI], limit: 0 } }],
    ['negative:limit-over-max', { body: { keys: [KNOWN_LEI], limit: 1001 } }],
    ['negative:oversized-batch-129', { body: { keys: syntheticLeiKeys(129, 5000) }, synthetic: true }],
    ['negative:malformed-json', { body: '{"keys":[' }],
    ['negative:invalid-pack-cid', { path: '/ontology/v2/index-lookup/notacid', body: { keys: [KNOWN_LEI] } }],
    ['negative:get-method', { method: 'GET', synthetic: false }],
  ];
  for (const [name, spec] of negatives) {
    summaries.push(await runCase(name, spec, 1, rows));
  }

  const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  const jsonlPath = path.join(OUT_DIR, 'results.jsonl');
  fs.writeFileSync(jsonlPath, jsonl);
  const sha256 = crypto.createHash('sha256').update(jsonl, 'utf8').digest('hex');

  const summary = {
    generatedAt: startedAt,
    finishedAt: new Date().toISOString(),
    targetUrl: BASE_URL + LOOKUP_PATH,
    repsPerCase: REPS,
    totalRequests: rows.length,
    resultsJsonlSha256: sha256,
    cases: summaries,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

  const table = summaries.map((s) =>
    '| ' + s.case + ' | ' + s.n + ' | ' + s.minMs + ' | ' + s.p50Ms + ' | ' + s.p95Ms + ' | ' + s.maxMs + ' | ' + [...new Set(s.statuses)].join(',') + ' |'
  ).join('\n');

  const readme = [
    '# Partitioned inverted index benchmark (955 shards, AWAI-4614 / AWAI-4502)',
    '',
    '- Measured at: ' + startedAt + ' (UTC, from Tokyo, macOS host)',
    '- Target: \`POST ' + BASE_URL + LOOKUP_PATH + '\`',
    '- Root pack: \`' + ROOT_PACK_CID + '\` (16 partitions, 955 shards reported by the live service)',
    '- Requests in this run: ' + rows.length + ' (reps per positive case: ' + REPS + ')',
    '- results.jsonl SHA-256: \`' + sha256 + '\`',
    '',
    '## Reproduction',
    '',
    '\`\`\`console',
    'node scripts/bench-inverted-index-partitioned.mts',
    '\`\`\`',
    '',
    'Re-running writes fresh measurements to \`docs/evidence/inverted-index-partitioned-bench-20261221/\` and replaces the listed timings and hash. Numbers in the committed JSONL are the values measured in this run.',
    '',
    '## Method and limits',
    '',
    '- Read-only POST lookups against the live service. No writes, no deploys, no DNS changes.',
    '- Latency is client wall-clock time from request start to full-body receipt, measured in Node fetch on this host. \`serverElapsedMs\` is the service-reported \`telemetry.elapsedMs\` when present.',
    '- \`rangeRequests\` counts B2 Range reads reported by the service telemetry. Zero with positive \`edgeCacheHits\` means the response was served from the aligned-segment edge cache, not that no bytes exist in B2.',
    '- \`cfCacheStatus\` is reported when Cloudflare emits it. POST responses are not stored by the shared HTTP cache, so a 200 with \`rangeRequests: 0\` reflects the Worker-level edge segment cache.',
    '- Keys labelled synthetic are generated with the deterministic formula used by \`test/inverted-index-partitioned.test.mts\`. Their match counts are reported as returned; absent synthetic keys return zero matches.',
    '- Negative cases run once each. A 422 status, when returned, is reported in the table as returned.',
    '',
    '## Results (client latency, ms)',
    '',
    '| case | n | min | p50 | p95 | max | http |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    table,
    '',
    '## Notes',
    '',
    '- Per-request rows, including partitionsQueried, rangeRequests, edgeCacheHits, and HTTP status for every request, are in \`results.jsonl\`.',
    '- This benchmark exercises the partitioned root route only. The multi-partition fan-out route (\`POST /ontology/v2/index-lookup\` without a pack CID) accepts at most 8 packs per request and is outside this measurement.',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(OUT_DIR, 'README.md'), readme);

  console.log(JSON.stringify({ outDir: OUT_DIR, totalRequests: rows.length, resultsJsonlSha256: sha256 }, null, 2));
}

await main();

