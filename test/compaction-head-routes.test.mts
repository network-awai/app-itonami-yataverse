// Compaction head routes (AWAI-4497, item 1257): publish-delta advances the B2 branch head through
// b2-conditional-cas and head reads it back, so POST /ontology/v2/compaction/execute can run live.
import assert from 'node:assert/strict';
import test from 'node:test';
import { projectOacToSnapshotV2 } from '../src/snapshot-v2/index.mts';
import { ASSHUKU_DEFAULT_INDEX_PARTITION_BYTES } from '../src/snapshot-v2/osdk-compaction-controller.mts';
import { SnapshotV2WriteEngine } from '../src/snapshot-v2/write-engine.mts';
import { createNodeZstdCodec } from '../src/snapshot-v2/zstd-node-codec.mts';
import { handle } from '../worker/src/index.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';

const zstd = createNodeZstdCodec();
const OAC_MODULE = `
(ontology yataverse.autopack.demo
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/autopack#")

  (class :demo/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:demo/name :demo/byte-size])
    (:optional [:demo/active])
    (:meaning "Auto-packed service entity"))

  (property :demo/name
    (:domain :demo/Service)
    (:range :kotoba/String)
    (:cardinality :one)
    (:index true)
    (:meaning "Service name"))

  (property :demo/byte-size
    (:domain :demo/Service)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:index true)
    (:meaning "Artifact size in bytes"))

  (property :demo/active
    (:domain :demo/Service)
    (:range :kotoba/Bool)
    (:cardinality :one)
    (:meaning "Active flag"))
)
`;

function policy(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hoshinId: 'hoshin-main',
    hyodai: 'Main branch auto-pack',
    taishoDomain: 'yataverse.autopack.demo',
    kiseiId: 'kisei-1',
    storageBackend: 'backblaze-b2',
    maxDeltaChainK: 3,
    maxPackBytes: 16 * 1024 * 1024,
    groupCommitMaxBatch: 16,
    compressionMode: 'zstd-per-page',
    singleZstdFrameRequired: true,
    l0EdgeCacheBytes: 65_536,
    indexPartitionMaxBytes: ASSHUKU_DEFAULT_INDEX_PARTITION_BYTES,
    autoTriggerEnabled: true,
    kokaStatus: 'active',
    koushinJikoku: '2026-12-16T00:00:00.000Z',
    r2Used: false,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    ...overrides,
  };
}

const URL_BASE = 'https://yataverse.com/ontology/v2/compaction';
const post = (path: string, body: unknown, deps: Record<string, unknown>, authorization?: string) =>
  handle(new Request(`${URL_BASE}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
    body: JSON.stringify(body),
  }), ENV, deps);

function deltas(count: number, oac = OAC_MODULE) {
  const model = projectOacToSnapshotV2(oac).ontologyModel;
  const writer = new SnapshotV2WriteEngine(model, { maxDeltaChainLength: 64, autoCompact: false });
  const out: Array<{ bytes: Uint8Array; commitCid: string }> = [];
  for (let i = 1; i <= count; i++) {
    const commit = writer.commit([
      { type: 'addObject', objectType: 'Service', row: { eid: i, name: `svc-${i}`, byteSize: i * 1024, active: i % 2 === 0 } },
    ]);
    out.push({ bytes: writer.getBranchDeltaChain('main').at(-1)!.packBytes, commitCid: commit.commitCid! });
  }
  return { model, out };
}

test('compaction routes: publish-delta x4, head read-back, execute compacts, head shows the base pack', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, zstdCompress: zstd.compress };
  const { model, out } = deltas(4);
  const target = { ontologyId: model.id, branch: 'main', oacModule: OAC_MODULE };

  assert.equal((await post('head', target, deps)).status, 404);

  const unauth = await post('publish-delta', { ...target, expectedHeadCommitCid: null, deltaPackBase64: Buffer.from(out[0]!.bytes).toString('base64') }, deps);
  assert.equal(unauth.status, 401);
  assert.equal(s.objects.size, 0, 'unauthenticated publish never touches B2');

  let expected: string | null = null;
  for (const d of out) {
    const r = await post('publish-delta', { ...target, expectedHeadCommitCid: expected, deltaPackBase64: Buffer.from(d.bytes).toString('base64') }, deps, `Bearer ${TOKEN}`);
    assert.equal(r.status, 201, await r.clone().text());
    const j = await r.json() as { head: { headCommitCid: string }; r2Used: boolean };
    assert.equal(j.head.headCommitCid, d.commitCid);
    assert.equal(j.r2Used, false);
    expected = d.commitCid;
  }

  // Stale expected head, missing precondition, another schema and a foreign ontology id are refused.
  const extra = deltas(5).out[4]!;
  const stale = await post('publish-delta', { ...target, expectedHeadCommitCid: out[1]!.commitCid, deltaPackBase64: Buffer.from(extra.bytes).toString('base64') }, deps, `Bearer ${TOKEN}`);
  assert.equal(stale.status, 409, await stale.clone().text());
  assert.equal(((await stale.json()) as { error: string }).error, ':store/head-cas-conflict');
  const noPre = await post('publish-delta', { ...target, deltaPackBase64: Buffer.from(extra.bytes).toString('base64') }, deps, `Bearer ${TOKEN}`);
  assert.equal(noPre.status, 400);
  const otherOac = OAC_MODULE.replace('(:meaning "Active flag")', '(:meaning "Active flag v2"))\n  (property :demo/region\n    (:domain :demo/Service)\n    (:range :kotoba/String)\n    (:cardinality :one)\n    (:meaning "Region")');
  const other = deltas(1, otherOac).out[0]!;
  const schema = await post('publish-delta', { ...target, expectedHeadCommitCid: expected, deltaPackBase64: Buffer.from(other.bytes).toString('base64') }, deps, `Bearer ${TOKEN}`);
  assert.equal(schema.status, 409); assert.equal(((await schema.json()) as { error: string }).error, 'schema-mismatch');
  const foreign = await post('head', { ...target, ontologyId: 'someone.else' }, deps);
  assert.equal(foreign.status, 400);

  const before = await post('head', target, deps);
  assert.equal(before.status, 200);
  const bj = await before.json() as { head: { headCommitCid: string; deltaPackCids: string[]; basePackCid: string | null } };
  assert.equal(bj.head.headCommitCid, expected);
  assert.equal(bj.head.deltaPackCids.length, 4);
  assert.equal(bj.head.basePackCid, null);

  const exec = await post('execute', { policy: policy(), ...target, expectedHeadCid: expected, danmenId: 'danmen-live' }, deps, `Bearer ${TOKEN}`);
  assert.equal(exec.status, 200, await exec.clone().text());
  const ej = await exec.json() as { reason: string; jikko: { resultBasePackCid: string; casStatus: string } };
  assert.equal(ej.reason, 'compacted'); assert.equal(ej.jikko.casStatus, 'committed');

  const after = await (await post('head', target, deps)).json() as { head: { deltaPackCids: string[]; basePackCid: string; headCasVersion: number } };
  assert.equal(after.head.deltaPackCids.length, 0);
  assert.equal(after.head.basePackCid, ej.jikko.resultBasePackCid);
  assert.equal(after.head.headCasVersion, 5);
  assert.ok(s.log.every((e: { host: string }) => e.host === 's3.us-west-004.backblazeb2.com'), 'B2 only');
});

test('compaction routes: compressionMode none compacts on a Worker without a zstd codec (production)', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const { model, out } = deltas(3);
  const target = { ontologyId: model.id, branch: 'main', oacModule: OAC_MODULE };
  let expected: string | null = null;
  for (const d of out) {
    const r = await post('publish-delta', { ...target, expectedHeadCommitCid: expected, deltaPackBase64: Buffer.from(d.bytes).toString('base64') }, deps, `Bearer ${TOKEN}`);
    assert.equal(r.status, 201, await r.clone().text());
    expected = d.commitCid;
  }
  const exec = await post('execute', { policy: policy({ compressionMode: 'none' }), ...target, expectedHeadCid: expected }, deps, `Bearer ${TOKEN}`);
  assert.equal(exec.status, 200, await exec.clone().text());
  const ej = await exec.json() as { reason: string; jikko: { resultBasePackCid: string } };
  assert.equal(ej.reason, 'compacted');
  const after = await (await post('head', target, deps)).json() as { head: { deltaPackCids: string[]; basePackCid: string } };
  assert.equal(after.head.deltaPackCids.length, 0);
  assert.equal(after.head.basePackCid, ej.jikko.resultBasePackCid);
});
