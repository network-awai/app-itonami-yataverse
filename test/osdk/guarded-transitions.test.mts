// Kanji #512 gaps 12(a)-(d) as the loopback server enforces them with the
// compiled models: guarded job transitions, modify actions, transition
// evidence, ExecutionRequest and WorkspaceLease.releasedBy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { startOsdkServer, type OsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';

type Json = any;
const token = randomBytes(32).toString('base64url');

function post(server: OsdkServer, pathName: string, body: Json): Promise<{ status: number; json: Json }> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: server.port, path: pathName, method: 'POST',
      headers: { host: `127.0.0.1:${server.port}`, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : undefined }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

const apply = (server: OsdkServer, ontology: string, action: string, parameters: Json) =>
  post(server, `/api/v2/ontologies/${ontology}/actions/${action}/apply`, { parameters, options: { returnEdits: 'ALL' } });

const failures = (response: { json: Json }): string[] =>
  (response.json.validation?.submissionCriteria ?? []).filter((c: Json) => c.result === 'INVALID').map((c: Json) => String(c.configuredFailureMessage).split(':')[0]);

async function expectRejected(response: Promise<{ status: number; json: Json }>, code: string) {
  const r = await response;
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.validation?.result, 'INVALID', JSON.stringify(r.json));
  assert.ok(failures(r).includes(code), `expected ${code}, got ${failures(r).join(', ')}`);
}

const at = '2026-12-02T15:00:00.000Z';

for (const spec of [
  { ontology: 'pc-7735hs-shipment', job: 'KanjiJob', transition: 'KanjiJobTransition', plan: 'plan-kanji-job', guarded: 'apply-kanji-job-transition' },
  { ontology: 'storage-worktree', job: 'CapacityRecoveryJob', transition: 'CapacityJobTransition', plan: 'plan-capacity-job', guarded: 'apply-capacity-job-transition' },
]) {
  test(`${spec.guarded} moves the job only along the allowed edges`, async () => {
    const server = await startOsdkServer({ models: loadModels([spec.ontology]), token, seed: false });
    const store = server.stores.get(spec.ontology)!;
    const step = (jobId: string, seq: number, fromState: string, toState: string, extra: Json = {}) => apply(server, spec.ontology, spec.guarded, {
      job: jobId, jobId, transitionId: `${jobId}#${seq}`, seq, fromState, toState, at, actor: 'test', actorMode: 'test',
      evidenceSha256: 'a'.repeat(64), evidenceJson: JSON.stringify({ seq, toState }), ...extra,
    });
    try {
      for (const jobId of ['job-a', 'job-b']) {
        const planned = await apply(server, spec.ontology, spec.plan, { jobId, state: 'planned', lastTransitionSeq: 0, kind: 'test', updatedAt: at });
        assert.equal(planned.status, 200, JSON.stringify(planned.json));
      }

      // Rejections leave no transition row and do not move the job.
      await expectRejected(step('job-a', 1, 'planned', 'admitted', { jobId: 'job-b' }), 'job-unknown-or-mismatch');
      await expectRejected(step('job-a', 1, 'admitted', 'running'), 'stale-from-state');
      await expectRejected(step('job-a', 1, 'planned', 'running', { gateAdmissionId: 'adm-1' }), 'illegal-transition');
      await expectRejected(step('job-a', 1, 'planned', 'admitted'), 'gate-admission-missing');
      await expectRejected(step('job-a', 0, 'planned', 'blocked'), 'stale-seq');
      const unknown = await step('job-missing', 1, 'planned', 'blocked');
      assert.equal(unknown.json.validation?.result, 'INVALID', 'a job object that does not exist must be rejected');
      assert.equal(store.all(spec.transition).length, 0);
      assert.equal(store.get(spec.job, 'job-a')!.state, 'planned');

      // An allowed edge records the transition and its evidence, and moves the job atomically.
      const ok = await step('job-a', 1, 'planned', 'admitted', { gateAdmissionId: 'adm-1' });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.deepEqual(ok.json.edits.edits.map((e: Json) => [e.type, e.objectType, e.primaryKey]),
        [['addObject', spec.transition, 'job-a#1'], ['modifyObject', spec.job, 'job-a']]);
      const job = store.get(spec.job, 'job-a')!;
      assert.equal(job.state, 'admitted');
      assert.equal(job.lastTransitionSeq, 1);
      assert.equal(job.updatedAt, at);
      assert.equal(store.get(spec.transition, 'job-a#1')!.evidenceJson, JSON.stringify({ seq: 1, toState: 'admitted' }));

      // The same seq again is a replay; the stored state is now admitted.
      await expectRejected(step('job-a', 1, 'admitted', 'running'), 'stale-seq');
      assert.equal((await step('job-a', 2, 'admitted', 'running')).status, 200);

      // removed is terminal.
      assert.equal((await step('job-b', 1, 'planned', 'blocked', { blockers: 'missing input' })).status, 200);
      assert.equal(store.get(spec.job, 'job-b')?.blockers, 'missing input');
      assert.equal((await step('job-b', 2, 'blocked', 'planned')).status, 200);
      assert.equal(Object.hasOwn(store.get(spec.job, 'job-b')!, 'blockers'), false);
      assert.equal(store.get(spec.transition, 'job-b#1')?.blockers, 'missing input');
      store.commit([{ type: 'modifyObject', objectType: spec.job, primaryKey: 'job-b', values: { state: 'removed' } }]);
      for (const to of ['planned', 'blocked', 'archived']) await expectRejected(step('job-b', 3, 'removed', to), 'illegal-transition');
    } finally {
      await server.close();
    }
  });

  test(`${spec.guarded} rejects a job stored before lastTransitionSeq existed`, async () => {
    const server = await startOsdkServer({ models: loadModels([spec.ontology]), token, seed: false });
    try {
      // A row written by the previous model has no lastTransitionSeq: the
      // seq criterion compares against null and fails closed until the row
      // is migrated (see docs/osdk-loopback-server.md).
      server.stores.get(spec.ontology)!.commit([{ type: 'addObject', objectType: spec.job, row: { jobId: 'legacy', state: 'blocked', kind: 'test' } }]);
      await expectRejected(apply(server, spec.ontology, spec.guarded, {
        job: 'legacy', jobId: 'legacy', transitionId: 'legacy#9', seq: 9, fromState: 'blocked', toState: 'planned', at, actor: 'test', actorMode: 'test',
      }), 'stale-seq');
    } finally {
      await server.close();
    }
  });
}

test('update-kanji-job cannot change state or lastTransitionSeq', async () => {
  const server = await startOsdkServer({ models: loadModels(['pc-7735hs-shipment']), token, seed: false });
  try {
    assert.equal((await apply(server, 'pc-7735hs-shipment', 'plan-kanji-job', { jobId: 'j', state: 'planned', lastTransitionSeq: 0 })).status, 200);
    for (const parameter of ['state', 'lastTransitionSeq']) {
      const r = await apply(server, 'pc-7735hs-shipment', 'update-kanji-job', { objectToModifyParameter: 'j', [parameter]: parameter === 'state' ? 'archived' : 7 });
      assert.equal(r.status, 400, JSON.stringify(r.json));
      assert.equal(r.json.errorName, 'ActionParameterNotFound');
    }
    const ok = await apply(server, 'pc-7735hs-shipment', 'update-kanji-job', { objectToModifyParameter: 'j', ownerActor: 'kanji', updatedAt: at });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const job = server.stores.get('pc-7735hs-shipment')!.get('KanjiJob', 'j')!;
    assert.equal(job.ownerActor, 'kanji');
    assert.equal(job.state, 'planned');
    assert.equal(job.lastTransitionSeq, 0);
  } finally {
    await server.close();
  }
});

test('update-capacity-job-release sets the release bytes only', async () => {
  const server = await startOsdkServer({ models: loadModels(['storage-worktree']), token, seed: false });
  try {
    assert.equal((await apply(server, 'storage-worktree', 'plan-capacity-job', { jobId: 'c', state: 'planned', lastTransitionSeq: 0, expectedReleaseBytes: 10 })).status, 200);
    const r = await apply(server, 'storage-worktree', 'update-capacity-job-release', { objectToModifyParameter: 'c', actualReleaseBytes: 8, updatedAt: at });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const job = server.stores.get('storage-worktree')!.get('CapacityRecoveryJob', 'c')!;
    assert.deepEqual([job.expectedReleaseBytes, job.actualReleaseBytes, job.state], [10, 8, 'planned']);
    const state = await apply(server, 'storage-worktree', 'update-capacity-job-release', { objectToModifyParameter: 'c', state: 'removed' });
    assert.equal(state.json.errorName, 'ActionParameterNotFound');
  } finally {
    await server.close();
  }
});

test('ExecutionRequest is recorded and a lease release keeps releasedBy', async () => {
  const server = await startOsdkServer({ models: loadModels(['bot-execution']), token, seed: false });
  const store = server.stores.get('bot-execution')!;
  try {
    const req = await apply(server, 'bot-execution', 'record-execution-request', {
      requestId: 'req-1', actorName: 'Yataverse', actorType: 'bot', operation: 'process-spawn', targetPath: '/x', requestedAt: at,
    });
    assert.equal(req.status, 200, JSON.stringify(req.json));
    assert.equal(store.get('ExecutionRequest', 'req-1')!.operation, 'process-spawn');

    assert.equal((await apply(server, 'bot-execution', 'acquire-workspace-lease', { leaseId: 'lease-1', requestId: 'req-1', state: 'active', acquiredAt: at })).status, 200);
    const released = await apply(server, 'bot-execution', 'release-workspace-lease', { objectToModifyParameter: 'lease-1', state: 'released', releasedAt: at, releasedBy: 'Yataverse' });
    assert.equal(released.status, 200, JSON.stringify(released.json));
    const lease = store.get('WorkspaceLease', 'lease-1')!;
    assert.deepEqual([lease.state, lease.releasedBy, lease.requestId], ['released', 'Yataverse', 'req-1']);
  } finally {
    await server.close();
  }
});
