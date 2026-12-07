// Syachi ontology on the loopback OSDK v2 server (Yataverse item 593).
//
// cloud-itonami/app-itonami-syachi pins ri.ontology.yataverse.ontology.syachi
// and talks to the server through the official @osdk/client 2.96.0. This
// drives an in-process server on an ephemeral loopback port with SYNTHETIC
// rows only (test/osdk/fixtures/syachi-synthetic.json): the raw v2 routes the
// client uses (objectSets/loadObjects, objectSets/aggregate, actionTypes list
// and get, actions/{action}/apply with VALIDATE_ONLY and VALIDATE_AND_EXECUTE)
// and the same calls through the client ($validateOnly, $returnEdits, a
// readback of the object the action created). No host data is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@osdk/client';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore, type Row } from '../../src/osdk/store.mts';
import { REGISTRY } from '../../src/osdk/sources.mts';

type Json = Record<string, any>;
const here = path.dirname(fileURLToPath(import.meta.url));
const RID = 'ri.ontology.yataverse.ontology.syachi';
const FIXTURE_FILE = path.join(here, 'fixtures', 'syachi-synthetic.json');

/** The synthetic fixture without its $comment key. */
function syachiFixture(): Record<string, Row[]> {
  const { $comment, ...rows } = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
  void $comment;
  return rows;
}

const CREATE_KEYS: Record<string, string> = {
  'create-automation': 'automationId', 'create-bot': 'botId', 'create-work-item': 'itemId', 'create-worktree': 'worktreeId',
  'post-message': 'messageId', 'record-audit': 'auditId', 'start-session': 'sessionId',
};
const ACTIONS = ['create-automation', 'create-bot', 'create-work-item', 'create-worktree', 'modify-automation', 'modify-session', 'modify-work-item', 'modify-worktree', 'post-message', 'record-audit', 'start-session'];

async function withServer(fn: (ctx: { url: string; token: string; store: OntologyStore; http: (method: string, route: string, body?: Json) => Promise<[number, Json]> }) => Promise<void>) {
  const [model] = loadModels(['syachi']);
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-syachi-'));
  new OntologyStore(model, dataDir).replaceAll(syachiFixture());
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: false, port: 0 });
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const http = async (method: string, route: string, body?: Json): Promise<[number, Json]> => {
      const response = await fetch(new URL(`api/v2/ontologies/${RID}/${route}`, server.url), {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return [response.status, await response.json() as Json];
    };
    await fn({ url: server.url, token, store: server.stores.get('syachi')!, http });
  } finally {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

test('syachi is registered from app-itonami-syachi@d87cb3e and compiles to 9 types, 10 links, 11 actions', () => {
  const entry = REGISTRY.find((item) => item.id === 'syachi');
  assert.deepEqual(entry?.upstream, { repo: 'cloud-itonami/app-itonami-syachi', commit: 'd87cb3e76afe8ade6cc8ec601050af5c277b99fd', path: 'ontology/ontology.mts' });
  const [model] = loadModels(['syachi']);
  assert.equal(model.rid, RID);
  assert.equal(model.source.sha256, '62520c0c3a20523b7e24dfcbfd5976720616465dc5f334037e4f6ac4251a92a4');
  assert.equal(model.source.matchesFolderIr, true, 'maker IR equals the source ontology.json');
  assert.equal(Object.keys(model.objectTypes).length, 9);
  assert.equal(model.links.length, 20);
  assert.deepEqual(Object.keys(model.actionTypes).sort(), ACTIONS);
  // Since d87cb3e every create action marks its primary key required.
  for (const [action, key] of Object.entries(CREATE_KEYS)) assert.equal(model.actionTypes[action].parameters[key].required, true, `${action}.${key}`);
});

test('the synthetic Syachi fixture carries no host paths, contacts or credentials', () => {
  const text = readFileSync(FIXTURE_FILE, 'utf8');
  assert.doesNotMatch(text, /\/Users\/|\/home\/|\/Volumes\/|@[a-z0-9-]+\.[a-z]{2,}|github\.com|Bearer|token/i);
  const rows = syachiFixture();
  assert.ok(rows.SyachiWorkItem.some((row) => row.status === 'needs-you'));
  for (const type of Object.keys(loadModels(['syachi'])[0].objectTypes)) assert.ok(rows[type]?.length, `${type} has synthetic rows`);
});

test('OSDK v2 routes: loadObjects, aggregate, actionTypes, apply VALIDATE_ONLY / VALIDATE_AND_EXECUTE and readback', async () => {
  await withServer(async ({ store, http }) => {
    // objectSets/loadObjects: the initial list and the Needs-you list.
    const base = { type: 'base', objectType: 'SyachiWorkItem' };
    let [status, body] = await http('POST', 'objectSets/loadObjects', { objectSet: base, select: [], pageSize: 100 });
    assert.equal(status, 200);
    assert.equal(body.data.length, 5);
    assert.equal(body.totalCount, '5');
    assert.equal(body.data[0].__apiName, 'SyachiWorkItem');
    const needsYou = { type: 'filter', objectSet: base, where: { type: 'eq', field: 'status', value: 'needs-you' } };
    [status, body] = await http('POST', 'objectSets/loadObjects', { objectSet: needsYou, select: [] });
    assert.equal(status, 200);
    assert.deepEqual(body.data.map((row: Json) => row.itemId).sort(), ['item-syn-001', 'item-syn-002']);

    // objectSets/aggregate: count, grouped by status.
    [status, body] = await http('POST', 'objectSets/aggregate', { objectSet: base, aggregation: [{ type: 'count', name: 'count' }], groupBy: [{ type: 'exact', field: 'status' }] });
    assert.equal(status, 200);
    assert.equal(body.accuracy, 'ACCURATE');
    const counts = Object.fromEntries(body.data.map((entry: Json) => [entry.group.status, entry.metrics[0].value]));
    assert.deepEqual(counts, { done: 1, 'in-progress': 1, 'needs-you': 2, waiting: 1 });
    [status, body] = await http('POST', 'objectSets/aggregate', { objectSet: needsYou, aggregation: [{ type: 'count' }, { type: 'max', field: 'version', name: 'maxVersion' }] });
    assert.equal(status, 200);
    assert.deepEqual(body.data[0].metrics, [{ name: 'count', value: 2 }, { name: 'maxVersion', value: 2 }]);

    // actionTypes list and get.
    [status, body] = await http('GET', 'actionTypes?pageSize=100');
    assert.equal(status, 200);
    assert.deepEqual(body.data.map((action: Json) => action.apiName).sort(), ACTIONS);
    [status, body] = await http('GET', 'actionTypes/create-work-item');
    assert.equal(status, 200);
    assert.equal(body.rid, 'ri.actions.yataverse.action-type.syachi.create-work-item');
    // The primary key is required in the metadata since d87cb3e (gap 11).
    assert.equal(body.parameters.itemId.required, true);
    for (const [action, key] of Object.entries(CREATE_KEYS)) {
      [status, body] = await http('GET', `actionTypes/${action}`);
      assert.equal(body.parameters[key].required, true, `${action}.${key}`);
    }
    [status, body] = await http('GET', 'actionTypes/no-such-action');
    assert.equal(status, 404);
    assert.equal(body.errorName, 'ActionTypeNotFound');

    // actions/{action}/apply: VALIDATE_ONLY writes nothing.
    const parameters = {
      itemId: 'item-syn-100', botId: 'bot-syn-builder', worktreeId: 'wt-syn-01', title: 'Synthetic decision', doneMeans: 'Decided',
      status: 'needs-you', priority: 'medium', version: 1, needsYouQuestion: 'Pick a synthetic option?', needsYouOptionsJson: '["a","b"]',
      recommendedOption: 'a', waitsOn: '', prUrl: '', updatedAt: '2026-12-02T00:00:00.000Z',
    };
    const version = store.version;
    [status, body] = await http('POST', 'actions/create-work-item/apply', { parameters, options: { mode: 'VALIDATE_ONLY', returnEdits: 'ALL' } });
    assert.equal(status, 200);
    assert.equal(body.validation.result, 'VALID');
    assert.equal(body.edits, undefined);
    assert.equal(store.version, version);
    assert.equal(store.all('SyachiWorkItem').length, 5);
    // A missing or invalid itemId is INVALID in both modes and writes nothing.
    const { itemId: _omit, ...missingItemId } = parameters;
    void _omit;
    const invalid: Array<[string, Json, string]> = [
      ['missing itemId', missingItemId, 'required'],
      ['invalid itemId', { ...parameters, itemId: 12345 }, 'parameterType'],
    ];
    for (const [label, bad, constraint] of invalid) {
      for (const mode of ['VALIDATE_ONLY', 'VALIDATE_AND_EXECUTE']) {
        [status, body] = await http('POST', 'actions/create-work-item/apply', { parameters: bad, options: { mode, returnEdits: 'ALL' } });
        assert.equal(status, 200, `${label} ${mode}`);
        assert.equal(body.validation.result, 'INVALID', `${label} ${mode}`);
        assert.equal(body.validation.parameters.itemId.result, 'INVALID', `${label} ${mode}`);
        assert.equal(body.validation.parameters.itemId.required, true, `${label} ${mode}`);
        assert.equal(body.validation.parameters.itemId.evaluatedConstraints[0].type, constraint, `${label} ${mode}`);
        assert.equal(body.edits, undefined, `${label} ${mode}: no edits`);
        assert.equal(store.version, version, `${label} ${mode}: no commit`);
        assert.equal(store.all('SyachiWorkItem').length, 5, `${label} ${mode}: object count unchanged`);
      }
    }

    // VALIDATE_AND_EXECUTE commits once and returns the edit.
    [status, body] = await http('POST', 'actions/create-work-item/apply', { parameters, options: { mode: 'VALIDATE_AND_EXECUTE', returnEdits: 'ALL' } });
    assert.equal(status, 200);
    assert.equal(body.validation.result, 'VALID');
    assert.equal(body.edits.type, 'edits');
    assert.deepEqual(body.edits.edits, [{ type: 'addObject', primaryKey: 'item-syn-100', objectType: 'SyachiWorkItem' }]);
    assert.equal(store.version, version + 1);

    // Readback of the created object, by key and through the Needs-you object set.
    [status, body] = await http('GET', 'objects/SyachiWorkItem/item-syn-100');
    assert.equal(status, 200);
    assert.equal(body.title, 'Synthetic decision');
    assert.equal(body.version, 1);
    [status, body] = await http('POST', 'objectSets/loadObjects', { objectSet: needsYou, select: [] });
    assert.equal(body.data.length, 3);
    [status, body] = await http('GET', 'objects/SyachiBot/bot-syn-builder/links/items');
    assert.ok(body.data.some((row: Json) => row.itemId === 'item-syn-100'));
  });
});

test('@osdk/client 2.96.0: fetchPage, aggregate, $validateOnly, $returnEdits and readback against syachi', async () => {
  await withServer(async ({ url, token, store }) => {
    const client = createClient(url, RID, async () => token);
    const items = client({ type: 'object', apiName: 'SyachiWorkItem' } as any) as any;

    // The Syachi WebView initial list: one page per object type.
    for (const [type, rows] of Object.entries(syachiFixture())) {
      const page: Json = await (client({ type: 'object', apiName: type } as any) as any).fetchPage({ $pageSize: 100 });
      assert.equal(page.data.length, rows.length, type);
    }
    const needsYou: Json = await items.where({ status: { $eq: 'needs-you' } }).fetchPage();
    assert.deepEqual(needsYou.data.map((row: Json) => row.$primaryKey).sort(), ['item-syn-001', 'item-syn-002']);

    const grouped: Json = await items.aggregate({ $select: { $count: 'unordered' }, $groupBy: { status: 'exact' } });
    assert.deepEqual(Object.fromEntries(grouped.map((entry: Json) => [entry.$group.status, entry.$count])), { done: 1, 'in-progress': 1, 'needs-you': 2, waiting: 1 });
    const total: Json = await items.aggregate({ $select: { $count: 'unordered', 'version:max': 'unordered' } });
    assert.equal(total.$count, 5);
    assert.equal(total.version.max, 3);

    // create-work-item: dry run, then execute with edits, then read it back.
    const params = {
      itemId: 'item-syn-200', botId: 'bot-syn-reviewer', worktreeId: 'wt-syn-03', title: 'Synthetic client item', doneMeans: 'Read back',
      status: 'needs-you', priority: 'low', version: 1, needsYouQuestion: 'Synthetic?', needsYouOptionsJson: '["yes","no"]',
      recommendedOption: 'yes', waitsOn: '', prUrl: '', updatedAt: '2026-12-02T01:00:00.000Z',
    };
    const create = client({ type: 'action', apiName: 'create-work-item' } as any) as any;
    const version = store.version;
    const dry: Json = await create.applyAction(params, { $validateOnly: true });
    assert.equal(dry.result, 'VALID');
    assert.equal(store.version, version);
    await assert.rejects(items.fetchOne('item-syn-200'));
    const edits: Json = await create.applyAction(params, { $returnEdits: true });
    assert.equal(edits.type, 'edits');
    assert.deepEqual(edits.addedObjects, [{ objectType: 'SyachiWorkItem', primaryKey: 'item-syn-200' }]);
    assert.equal(store.version, version + 1);
    const created: Json = await items.fetchOne('item-syn-200');
    assert.equal(created.$primaryKey, 'item-syn-200');
    assert.equal(created.title, 'Synthetic client item');

    // modify-work-item resolves the Needs-you decision on the created object.
    const modify = client({ type: 'action', apiName: 'modify-work-item' } as any) as any;
    const resolve = { objectToModifyParameter: 'item-syn-200', status: 'in-progress', version: 2, needsYouQuestion: '', recommendedOption: '' };
    assert.equal((await modify.applyAction(resolve, { $validateOnly: true }) as Json).result, 'VALID');
    assert.equal(store.version, version + 1);
    const modified: Json = await modify.applyAction(resolve, { $returnEdits: true });
    assert.deepEqual(modified.modifiedObjects, [{ objectType: 'SyachiWorkItem', primaryKey: 'item-syn-200' }]);
    const after: Json = await items.fetchOne('item-syn-200');
    assert.equal(after.status, 'in-progress');
    assert.equal(after.version, 2);
    assert.equal(after.title, 'Synthetic client item', 'unset parameters keep their values');
    const stillNeedsYou: Json = await items.where({ status: { $eq: 'needs-you' } }).fetchPage();
    assert.equal(stillNeedsYou.data.length, 2);

    // Every action dry-runs VALID on the synthetic store without writing.
    const before = store.version;
    const samples: Record<string, Json> = {
      'create-automation': { automationId: 'auto-syn-9', botId: 'bot-syn-builder', name: 'Synthetic', triggerKind: 'cron', triggerRule: '0 0 * * *', enabled: true },
      'create-bot': { botId: 'bot-syn-9', hostId: 'host-syn-01', name: 'Synthetic Bot 9' },
      'create-work-item': { ...params, itemId: 'item-syn-9' },
      'create-worktree': { worktreeId: 'wt-syn-9', projectId: 'proj-syn-alpha', hostId: 'host-syn-01', name: 'wt-9', branch: 'syn/9', path: '/synthetic/worktrees/wt-9' },
      'modify-automation': { objectToModifyParameter: 'auto-syn-01', enabled: false },
      'modify-session': { objectToModifyParameter: 'sess-syn-01', mode: 'terminal' },
      'modify-work-item': { objectToModifyParameter: 'item-syn-003', status: 'in-progress' },
      'modify-worktree': { objectToModifyParameter: 'wt-syn-01', dirtyFilesCount: 0 },
      'post-message': { messageId: 'msg-syn-9', sessionId: 'sess-syn-01', senderKind: 'owner', kind: 'prompt', body: 'Synthetic' },
      'record-audit': { auditId: 'audit-syn-9', actionName: 'create-bot', outcome: 'applied', summary: 'Synthetic' },
      'start-session': { sessionId: 'sess-syn-9', botId: 'bot-syn-builder', worktreeId: 'wt-syn-01', title: 'Synthetic', mode: 'chat' },
    };
    for (const name of ACTIONS) {
      const out: Json = await (client({ type: 'action', apiName: name } as any) as any).applyAction(samples[name], { $validateOnly: true });
      assert.equal(out.result, 'VALID', name);
    }
    assert.equal(store.version, before);
  });
});

test('a stopped syachi server is a connection error, not stale data', async () => {
  const [model] = loadModels(['syachi']);
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-syachi-stop-'));
  new OntologyStore(model, dataDir).replaceAll(syachiFixture());
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: false, port: 0 });
  try {
    const client = createClient(server.url, RID, async () => token);
    const items = client({ type: 'object', apiName: 'SyachiWorkItem' } as any) as any;
    assert.equal((await items.fetchPage()).data.length, 5);
    await server.close();
    await assert.rejects(items.fetchPage(), (error: any) => /fetch failed|ECONNREFUSED/i.test(`${error?.message} ${error?.cause?.message ?? ''} ${error?.cause?.code ?? ''}`));
  } finally {
    await server.close().catch(() => {});
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('under the resident profile syachi serves nothing: no object types, no actions (gap 12)', async () => {
  const [model] = loadModels(['syachi']);
  assert.deepEqual(model.resident, { objectTypes: [], actions: {} });
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-syachi-resident-'));
  new OntologyStore(model, dataDir).replaceAll(syachiFixture());
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: false, port: 0, profile: 'resident' });
  try {
    const get = async (route: string) => (await fetch(new URL(`api/v2/ontologies/${RID}/${route}`, server.url), { headers: { authorization: `Bearer ${token}` } })).status;
    for (const type of Object.keys(model.objectTypes)) {
      assert.equal(await get(`objectTypes/${type}`), 404, type);
      assert.equal(await get(`objects/${type}`), 404, type);
    }
    for (const action of ACTIONS) assert.equal(await get(`actionTypes/${action}`), 404, action);
    const response = await fetch(new URL(`api/v2/ontologies/${RID}/actions/create-work-item/apply`, server.url), {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ parameters: { itemId: 'item-syn-300' }, options: { mode: 'VALIDATE_ONLY' } }),
    });
    assert.equal(response.status, 404);
    assert.equal(server.stores.get('syachi')!.all('SyachiWorkItem').length, 5);
  } finally {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
