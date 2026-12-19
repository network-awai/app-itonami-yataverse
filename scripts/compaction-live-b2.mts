// Live snapshot-v2 compaction probe on https://yataverse.com (AWAI-4497, item 1257).
//
//   node scripts/compaction-live-b2.mts [--target https://yataverse.com] [--branch <name>] [--deltas 3]
//
// Builds a small demo ontology, publishes K delta packs to a fresh branch through
// POST /ontology/v2/compaction/publish-delta (each one advances the B2 branch head through
// b2-conditional-cas, which on Backblaze B2 is check-then-write after a 501), reads the head back,
// evaluates (VALIDATE_ONLY), executes the compaction (VALIDATE_AND_EXECUTE) and reads the head back
// again: it must have no deltas left and point at the compacted base pack.
//
// Auth: YATAVERSE_WRITE_TOKEN, or the first line of ~/.config/yataverse/auth (Bearer <token>).
// The token is never printed. Output: a JSON receipt with CIDs, counts and HTTP statuses only.
// Backblaze B2 only (r2Used: false); the demo rows hold no personal data.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { projectOacToSnapshotV2 } from '../src/snapshot-v2/index.mts';
import { SnapshotV2WriteEngine } from '../src/snapshot-v2/write-engine.mts';

const OAC_MODULE = `
(ontology yataverse.compaction.liveprobe
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/compaction-liveprobe#")
  (class :probe/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:probe/name :probe/byte-size])
    (:optional [])
    (:meaning "Synthetic service row for the live compaction probe"))
  (property :probe/name
    (:domain :probe/Service)
    (:range :kotoba/String)
    (:cardinality :one)
    (:index true)
    (:meaning "Synthetic name"))
  (property :probe/byte-size
    (:domain :probe/Service)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:meaning "Synthetic size"))
)
`;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

function authHeader(): string {
  const env = process.env.YATAVERSE_WRITE_TOKEN?.trim();
  const raw = env || readFileSync(join(process.env.YATAVERSE_CONFIG_DIR || join(homedir(), '.config', 'yataverse'), 'auth'), 'utf8').split('\n')[0]!.trim();
  if (!raw) throw new Error('no write token');
  return raw.includes(' ') ? raw : `Bearer ${raw}`;
}

const target = new URL(arg('target', 'https://yataverse.com'));
if (target.protocol !== 'https:') throw new Error('--target must be https');
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
const branch = arg('branch', `live-${stamp.toLowerCase()}`);
const k = Number(arg('deltas', '3'));
if (!Number.isInteger(k) || k < 2 || k > 16) throw new Error('--deltas must be 2..16');

const model = projectOacToSnapshotV2(OAC_MODULE).ontologyModel;
const base = { ontologyId: model.id, branch, oacModule: OAC_MODULE };
const policy = {
  hoshinId: 'hoshin-liveprobe',
  hyodai: 'Live compaction probe',
  taishoDomain: model.id,
  kiseiId: 'kisei-liveprobe',
  storageBackend: 'backblaze-b2',
  maxDeltaChainK: k,
  maxPackBytes: 16 * 1024 * 1024,
  groupCommitMaxBatch: 16,
  // The production Worker has no zstd codec bound; uncompressed pages keep the probe exact.
  compressionMode: 'none',
  singleZstdFrameRequired: true,
  l0EdgeCacheBytes: 65_536,
  indexPartitionMaxBytes: 14.5 * 1024 * 1024,
  autoTriggerEnabled: true,
  kokaStatus: 'active',
  koushinJikoku: new Date().toISOString(),
  r2Used: false,
  fullTextBytesHeld: 0,
  piiExcluded: true,
};

const auth = authHeader();
async function post(path: string, body: unknown, withAuth: boolean) {
  const res = await fetch(new URL(`/ontology/v2/compaction/${path}`, target), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(withAuth ? { authorization: auth } : {}) },
    body: JSON.stringify(body),
    redirect: 'error',
  });
  const text = await res.text();
  let json: Record<string, any> = {};
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json };
}
function must(cond: unknown, what: string, detail: unknown): asserts cond {
  if (!cond) throw new Error(`${what}: ${JSON.stringify(detail).slice(0, 400)}`);
}

const steps: Record<string, unknown>[] = [];
const headBefore = await post('head', base, false);
steps.push({ step: 'head-before', status: headBefore.status });
must(headBefore.status === 404, 'fresh branch must have no head', headBefore);

const writer = new SnapshotV2WriteEngine(model, { maxDeltaChainLength: 64, autoCompact: false, defaultBranch: branch });
let expected: string | null = null;
let deltaBytes = 0;
for (let i = 1; i <= k; i++) {
  const commit = writer.commit([{ type: 'addObject', objectType: 'Service', row: { eid: i, name: `probe-${i}`, byteSize: i * 512 } }]);
  const pack = writer.getBranchDeltaChain(branch).at(-1)!.packBytes;
  deltaBytes += pack.length;
  const r = await post('publish-delta', { ...base, expectedHeadCommitCid: expected, deltaPackBase64: Buffer.from(pack).toString('base64') }, true);
  steps.push({ step: `publish-delta-${i}`, status: r.status, deltaPackCid: r.json.deltaPackCid, headCasVersion: r.json.head?.headCasVersion });
  must(r.status === 201 && r.json.head?.headCommitCid === commit.commitCid, `publish-delta ${i}`, r);
  expected = commit.commitCid!;
}

const mid = await post('head', base, false);
steps.push({ step: 'head-after-deltas', status: mid.status, deltaPackCids: mid.json.head?.deltaPackCids?.length, headCasVersion: mid.json.head?.headCasVersion });
must(mid.status === 200 && mid.json.head.headCommitCid === expected && mid.json.head.deltaPackCids.length === k, 'head read-back after deltas', mid);

const branchHead = { branchName: branch, headCid: expected, basePackCid: null, deltaCount: k, deltaBytes };
const evaluate = await post('evaluate', { policy, branchHead }, false);
steps.push({ step: 'evaluate', status: evaluate.status, shouldCompact: evaluate.json.shouldCompact, b2Mutations: evaluate.json.b2Mutations });
must(evaluate.status === 200 && evaluate.json.shouldCompact === true, 'evaluate', evaluate);

const execute = await post('execute', { policy, ...base, expectedHeadCid: expected, danmenId: `danmen-${branch}` }, true);
steps.push({ step: 'execute', status: execute.status, reason: execute.json.reason, casStatus: execute.json.jikko?.casStatus, mergedDeltaCount: execute.json.jikko?.mergedDeltaCount, resultBasePackCid: execute.json.jikko?.resultBasePackCid });
must(execute.status === 200 && execute.json.reason === 'compacted', 'execute', execute);

const after = await post('head', base, false);
steps.push({ step: 'head-after-compaction', status: after.status, deltaPackCids: after.json.head?.deltaPackCids?.length, basePackCid: after.json.head?.basePackCid, headCasVersion: after.json.head?.headCasVersion });
must(after.status === 200 && after.json.head.deltaPackCids.length === 0 && after.json.head.basePackCid === execute.json.jikko.resultBasePackCid,
  'head read-back after compaction', after);

console.log(JSON.stringify({
  ok: true,
  schemaVersion: 'yataverse-compaction-live-receipt/v1',
  issue: 'AWAI-4497',
  orcaItem: 1257,
  recordedAt: new Date().toISOString(),
  target: target.origin,
  ontologyId: model.id,
  branch,
  deltas: k,
  descriptorBlockCid: after.json.head.descriptorBlockCid,
  headCommitCid: after.json.head.headCommitCid,
  basePackCid: after.json.head.basePackCid,
  steps,
  storageBackend: 'backblaze-b2',
  r2Used: false,
  piiExcluded: true,
  secretsLogged: false,
}, null, 2));
