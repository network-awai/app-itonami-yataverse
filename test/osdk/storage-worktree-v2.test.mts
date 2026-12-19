// storage-worktree ontology v2 (Yataverse item 617): ManagedFolderNode,
// IssueCorrelation, WorktreeTriageAction and PrunableWorktreeRef, their six
// link types and five actions, served by the loopback server from the
// committed model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { startOsdkServer, type OsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';

type Json = any;
const token = randomBytes(32).toString('base64url');
const ID = 'storage-worktree';
const at = '2026-12-03T09:00:00.000Z';

function call(server: OsdkServer, method: string, pathName: string, body?: Json): Promise<{ status: number; json: Json }> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: server.port, path: pathName, method,
      headers: { host: `127.0.0.1:${server.port}`, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : undefined }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const base = `/api/v2/ontologies/${ID}`;
const apply = (server: OsdkServer, action: string, parameters: Json) =>
  call(server, 'POST', `${base}/actions/${action}/apply`, { parameters, options: { returnEdits: 'ALL' } });
const linked = async (server: OsdkServer, type: string, pk: string, link: string) => {
  const r = await call(server, 'GET', `${base}/objects/${type}/${encodeURIComponent(pk)}/links/${link}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.data.map((row: Json) => row.__primaryKey);
};

const NEW_TYPES = { ManagedFolderNode: 'folderId', IssueCorrelation: 'correlationId', WorktreeTriageAction: 'triageId', PrunableWorktreeRef: 'pruneRefId' };
const NEW_LINKS = [
  ['repo-prunable-refs', 'GitRepo', 'PrunableWorktreeRef', 'repoId'],
  ['worktree-correlations', 'GitWorktree', 'IssueCorrelation', 'worktreeId'],
  ['run-managed-folders', 'HygieneRun', 'ManagedFolderNode', 'runId'],
  ['run-prunable-refs', 'HygieneRun', 'PrunableWorktreeRef', 'runId'],
  ['correlation-triage-actions', 'IssueCorrelation', 'WorktreeTriageAction', 'correlationId'],
  ['volume-managed-folders', 'StorageVolumeState', 'ManagedFolderNode', 'volumeId'],
];
const NEW_ACTIONS = {
  'record-managed-folder': ['addObject', 'ManagedFolderNode'],
  'update-folder-disposition': ['modifyObject', 'ManagedFolderNode'],
  'correlate-worktree-issue': ['addObject', 'IssueCorrelation'],
  'execute-worktree-triage': ['addObject', 'WorktreeTriageAction'],
  'record-prunable-worktree-ref': ['addObject', 'PrunableWorktreeRef'],
};

test('storage-worktree v2 model has 24 object types, 27 link types and 25 actions', () => {
  const [model] = loadModels([ID]);
  assert.equal(Object.keys(model.objectTypes).length, 24);
  assert.equal(new Set(model.links.map((link) => link.linkTypeId)).size, 27);
  assert.equal(model.links.length, 54);
  assert.equal(Object.keys(model.actionTypes).length, 25);
  for (const [type, pk] of Object.entries(NEW_TYPES)) assert.equal(model.objectTypes[type]?.primaryKey, pk, type);
  for (const [linkTypeId, one, many, key] of NEW_LINKS) {
    const sides = model.links.filter((link) => link.linkTypeId === linkTypeId);
    assert.deepEqual(sides.map((link) => [link.sourceType, link.targetType, link.cardinality, link.foreignKeyProperty]).sort(),
      [[one, many, 'MANY', key], [many, one, 'ONE', key]].sort(), linkTypeId);
  }
  for (const [action, [kind, type]] of Object.entries(NEW_ACTIONS)) {
    assert.deepEqual(model.actionTypes[action]?.rules.map((rule: Json) => [rule.type, rule.objectType]), [[kind, type]], action);
  }
  // A ManagedFolderNode keeps its identity, run and volume through a disposition update.
  const modify = model.actionTypes['update-folder-disposition'];
  for (const fixed of ['folderId', 'runId', 'volumeId', 'volumeScope', 'path']) assert.ok(!(fixed in modify.parameters), fixed);
});

test('new actions record, update and link the v2 objects over the loopback API', async () => {
  const [model] = loadModels([ID]);
  const server = await startOsdkServer({ models: [model], token, seed: false });
  const store = server.stores.get(ID)!;
  try {
    store.commit([
      { type: 'addObject', objectType: 'HygieneRun', row: { runId: 'run-1' } },
      { type: 'addObject', objectType: 'StorageVolumeState', row: { volumeId: 'vol-261201' } },
      { type: 'addObject', objectType: 'GitRepo', row: { repoId: 'repo-1' } },
      { type: 'addObject', objectType: 'GitWorktree', row: { worktreeId: 'wt-1' } },
    ], { persist: false });

    const ok = async (action: string, parameters: Json) => {
      const r = await apply(server, action, parameters);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.validation?.result, 'VALID', JSON.stringify(r.json));
      return r.json.edits.edits.map((e: Json) => [e.type, e.objectType, e.primaryKey]);
    };

    assert.deepEqual(await ok('record-managed-folder', {
      folderId: 'folder-1', runId: 'run-1', volumeId: 'vol-261201', volumeScope: '261201', path: '/Volumes/261201/github',
      folderCategory: 'repo-root', ownerBot: 'kanji', sizeBytes: 1024, itemCount: 3, containsGitCount: 2,
      protectedBoundary: true, protectedReason: 'canonical-root', disposition: 'keep', observedAt: at,
    }), [['addObject', 'ManagedFolderNode', 'folder-1']]);
    assert.deepEqual(await ok('update-folder-disposition', {
      objectToModifyParameter: 'folder-1', disposition: 'salvage-then-prune', blockers: 'unpushed-commits', linearIssueKey: 'JUN-1', observedAt: at,
    }), [['modifyObject', 'ManagedFolderNode', 'folder-1']]);
    const folder = store.get('ManagedFolderNode', 'folder-1')!;
    assert.equal(folder.disposition, 'salvage-then-prune');
    assert.equal(folder.blockers, 'unpushed-commits');
    assert.equal(folder.path, '/Volumes/261201/github');
    assert.equal(folder.protectedBoundary, true);

    assert.deepEqual(await ok('correlate-worktree-issue', {
      correlationId: 'corr-1', runId: 'run-1', worktreeId: 'wt-1', folderId: 'folder-1', worktreePath: '/wt/kanji/task', repoSlug: 'org/repo',
      branch: 'kanji/task', headSha: 'b'.repeat(40), linearIssueKey: 'JUN-1', githubPrNumber: 7, githubPrDraft: false,
      matchConfidence: 'exact', recommendedAction: 'review-merge', observedAt: at,
    }), [['addObject', 'IssueCorrelation', 'corr-1']]);
    assert.deepEqual(await ok('execute-worktree-triage', {
      triageId: 'triage-1', runId: 'run-1', correlationId: 'corr-1', worktreeId: 'wt-1', worktreePath: '/wt/kanji/task', actionKind: 'salvage',
      status: 'done', gateAdmissionId: 'adm-1', archiveSha256: 'c'.repeat(64), releasedBytes: 512, executedAt: at,
    }), [['addObject', 'WorktreeTriageAction', 'triage-1']]);
    assert.deepEqual(await ok('record-prunable-worktree-ref', {
      pruneRefId: 'prune-1', runId: 'run-1', repoId: 'repo-1', commonDir: '/repo/.git', registeredPath: '/Volumes/261201/old',
      status: 'path-drifted', resolvedCandidatePath: '/Volumes/261201/new', actionTaken: 'repair', observedAt: at,
    }), [['addObject', 'PrunableWorktreeRef', 'prune-1']]);

    // Both directions of every new link type resolve.
    assert.deepEqual(await linked(server, 'HygieneRun', 'run-1', 'managedFolders'), ['folder-1']);
    assert.deepEqual(await linked(server, 'HygieneRun', 'run-1', 'prunableRefs'), ['prune-1']);
    assert.deepEqual(await linked(server, 'StorageVolumeState', 'vol-261201', 'managedFolders'), ['folder-1']);
    assert.deepEqual(await linked(server, 'ManagedFolderNode', 'folder-1', 'run'), ['run-1']);
    assert.deepEqual(await linked(server, 'ManagedFolderNode', 'folder-1', 'volume'), ['vol-261201']);
    assert.deepEqual(await linked(server, 'GitWorktree', 'wt-1', 'correlations'), ['corr-1']);
    assert.deepEqual(await linked(server, 'IssueCorrelation', 'corr-1', 'worktree'), ['wt-1']);
    assert.deepEqual(await linked(server, 'IssueCorrelation', 'corr-1', 'triageActions'), ['triage-1']);
    assert.deepEqual(await linked(server, 'WorktreeTriageAction', 'triage-1', 'correlation'), ['corr-1']);
    assert.deepEqual(await linked(server, 'GitRepo', 'repo-1', 'prunableRefs'), ['prune-1']);
    assert.deepEqual(await linked(server, 'PrunableWorktreeRef', 'prune-1', 'repo'), ['repo-1']);
    assert.deepEqual(await linked(server, 'PrunableWorktreeRef', 'prune-1', 'run'), ['run-1']);

    // Modifying a folder that was never recorded is rejected and adds nothing.
    const missing = await apply(server, 'update-folder-disposition', { objectToModifyParameter: 'folder-missing', disposition: 'prune' });
    assert.notEqual(missing.json?.validation?.result, 'VALID', JSON.stringify(missing.json));
    assert.equal(store.all('ManagedFolderNode').length, 1);
  } finally {
    await server.close();
  }
});
