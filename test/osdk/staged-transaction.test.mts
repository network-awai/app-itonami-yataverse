import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__executeStreamingFunction as streamingFunction } from '@osdk/api/unstable';
import { OntologyTransactions } from '@osdk/foundry.ontologies';
import { createWriteableClient, flushEdits } from '@osdk/functions/unstable-do-not-use';
import type { ActionTypeModel } from '../../src/osdk/model.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer, type StagedActionContext } from '../../src/osdk/server.mts';

const parent = { type: 'object', apiName: 'ItonamiAppScreen' } as any;
const review = { type: 'object', apiName: 'ItonamiReviewItem' } as any;
const mainAction = { type: 'action', apiName: 'stage-review' } as const;
const nestedAction = { type: 'action', apiName: 'stage-title' } as const;
const sqlFunction = { type: 'query', apiName: 'stagedReviewSummaries' } as any;
const deniedAction = { type: 'action', apiName: 'other-title' } as const;

function action(name: string): ActionTypeModel {
  return { apiName: name, displayName: name, rules: [], criteria: [], parameters: {}, parameterOrdering: [] };
}

function model() {
  const [definition] = loadModels(['itonami-ui']);
  return { ...definition, actionTypes: { ...definition.actionTypes,
    [mainAction.apiName]: action(mainAction.apiName),
    [nestedAction.apiName]: action(nestedAction.apiName),
    [deniedAction.apiName]: action(deniedAction.apiName),
  } };
}

function credentials(context: StagedActionContext) {
  return createWriteableClient<any>(context.transactionId, context.baseUrl, context.ontologyRid, async () => context.token);
}

test('a registered Action commits official SDK staged object and link edits together', async t => {
  const definition = model();
  const token = randomBytes(32).toString('base64url');
  const ready = Promise.withResolvers<StagedActionContext>();
  const finish = Promise.withResolvers<void>();
  t.after(() => finish.resolve());
  let nestedRuns = 0;
  const server = await startOsdkServer({
    models: [definition], token, seed: false,
    sqlFunctions: [{
      apiName: sqlFunction.apiName,
      sql: 'SELECT reviewId, summary FROM ItonamiReviewItem ORDER BY reviewId',
    }],
    stagedActions: [{
      ontology: definition.rid, actionType: mainAction.apiName,
      editObjectTypes: [review.apiName], editLinks: [{ objectType: parent.apiName, linkType: 'reviews' }],
      invokeActions: [nestedAction.apiName],
      async execute(context) {
        const client = credentials(context);
        const screen = await client(parent).fetchOne('s1');
        const old = await client(review).fetchOne('old');
        await client.create(review, { reviewId: 'new', summary: 'created' });
        const created = await client(review).fetchOne('new');
        await client.update(created, { summary: 'staged' });
        await client.unlink(screen, 'reviews', old);
        await client.link(screen, 'reviews', created);
        await client.delete(old);
        const rows = await client(parent).where({ screenId: 's1' }).pivotTo('reviews').fetchPage();
        assert.deepEqual(rows.data.map(row => [row.$primaryKey, row.summary]), [['new', 'staged']]);
        await assert.rejects(client(deniedAction).applyAction({}), { statusCode: 403, errorName: 'TransactionActionNotPermitted' });
        await client(nestedAction).applyAction({});
        assert.equal((await client(parent).fetchOne('s1')).title, 'nested');
        const report = await client(sqlFunction).executeFunction({});
        assert.ok(report.some(row => Object.values(row).includes('staged')));
        assert.deepEqual(await Array.fromAsync(client(streamingFunction).executeStreamingFunction(sqlFunction, {})), report);
        await flushEdits(client);
        ready.resolve(context);
        await finish.promise;
        assert.equal((await client(review).fetchOne('other')).summary, 'outside latest');
        assert.equal((await client(review).fetchOne('new')).summary, 'staged');
      },
    }, {
      ontology: definition.rid, actionType: nestedAction.apiName, editObjectTypes: [parent.apiName],
      async execute(context) {
        nestedRuns++;
        const client = credentials(context);
        assert.equal((await client(review).fetchOne('new')).summary, 'staged');
        await client.update(await client(parent).fetchOne('s1'), { title: 'nested' });
        await flushEdits(client);
      },
    }, {
      ontology: definition.rid, actionType: deniedAction.apiName,
      execute() { assert.fail('an ungranted action was invoked'); },
    }],
  });
  t.after(() => server.close());
  const store = server.stores.get(definition.id)!;
  store.replaceAll({ ItonamiAppScreen: [{ screenId: 's1', title: 'committed' }],
    ItonamiReviewItem: [{ reviewId: 'old', screenId: 's1' }, { reviewId: 'other', summary: 'outside original' }] });
  const notifications: string[][] = [];
  const unsubscribe = store.onChange(changes => notifications.push(changes.map(change => String(change.primaryKey))));
  t.after(unsubscribe);
  const outside = createClient(server.url, definition.rid, async () => token);
  assert.equal((await outside(mainAction).applyAction({}, { $validateOnly: true })).result, 'VALID');
  assert.equal(nestedRuns, 0);
  const actionRun = outside(mainAction).applyAction({}, { $returnEdits: true });
  const context = await Promise.race([ready.promise, actionRun.then(() => assert.fail('Action finished before the staging check'))]);
  assert.equal(nestedRuns, 1);
  assert.equal((await outside(parent).fetchOne('s1')).title, 'committed');
  assert.deepEqual((await outside(parent).where({ screenId: 's1' }).pivotTo('reviews').fetchPage()).data.map(row => row.$primaryKey), ['old']);
  const platform = createPlatformClient(server.url, async () => token);
  const privateStream = await fetch(new URL(`/api/v2/functions/queries/${sqlFunction.apiName}/streamingExecute?preview=true&transactionId=${context.transactionId}`, server.url), {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ontology: definition.rid }),
  });
  assert.equal(privateStream.status, 404);
  assert.equal((await privateStream.json()).errorName, 'OntologyTransactionNotFound');
  await assert.rejects(OntologyTransactions.postEdits(platform, definition.rid, context.transactionId, { edits: [] }, { preview: true }),
    { statusCode: 404, errorName: 'OntologyTransactionNotFound' });
  const credentialsClient = createPlatformClient(server.url, async () => context.token);
  await assert.rejects(OntologyTransactions.postEdits(credentialsClient, definition.rid, context.transactionId, { edits: [
    { type: 'modifyObject', objectType: parent.apiName, primaryKey: 's1', properties: { title: 'unauthorized' } },
  ] }, { preview: true }), { statusCode: 403, errorName: 'TransactionEditNotPermitted' });
  await assert.rejects(OntologyTransactions.postEdits(credentialsClient, definition.rid, context.transactionId, { edits: [
    { type: 'modifyObject', objectType: review.apiName, primaryKey: 'new', properties: { summary: 'partial edit' } },
    { type: 'addObject', objectType: review.apiName, properties: { reviewId: 'new' } },
  ] }, { preview: true }), { statusCode: 409, errorName: 'ObjectAlreadyExists' });
  assert.equal((await credentials(context)(review).fetchOne('new')).summary, 'staged');
  assert.deepEqual(notifications, []);
  store.commit([{ type: 'modifyObject', objectType: review.apiName, primaryKey: 'other', values: { summary: 'outside latest' } }]);
  finish.resolve();
  const edits = await actionRun;
  assert.equal(edits.addedLinks.length, 1);
  assert.equal(edits.addedLinks[0].bSideObject.primaryKey, 'new');
  assert.equal(edits.deletedLinks.length, 1);
  assert.equal(edits.deletedLinks[0].bSideObject.primaryKey, 'old');
  assert.equal(notifications.length, 2);
  assert.deepEqual(notifications[0], ['other']);
  assert.ok(notifications[1].includes('new'));
  assert.equal((await outside(parent).fetchOne('s1')).title, 'nested');
  assert.deepEqual((await outside(parent).where({ screenId: 's1' }).pivotTo('reviews').fetchPage()).data.map(row => [row.$primaryKey, row.summary]), [['new', 'staged']]);
  await assert.rejects(outside(review).fetchOne('old'));
  await assert.rejects(OntologyTransactions.postEdits(credentialsClient, definition.rid, context.transactionId, { edits: [] }, { preview: true }),
    { statusCode: 401 });
});

test('failed and conflicting staged Actions discard every pending edit', async t => {
  const definition = model();
  const token = randomBytes(32).toString('base64url');
  let conflict = false;
  const prepared = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  t.after(() => finish.resolve());
  const server = await startOsdkServer({
    models: [definition], token, seed: false,
    stagedActions: [{
      ontology: definition.rid, actionType: mainAction.apiName, editObjectTypes: [review.apiName],
      async execute(context) {
        const client = credentials(context);
        const existing = await client(review).fetchOne('r');
        await client.update(existing, { summary: 'stage' });
        await client.create(review, { reviewId: 'private' });
        await flushEdits(client);
        if (!conflict) throw new Error('Host function failed');
        prepared.resolve();
        await finish.promise;
        assert.equal((await client(review).fetchOne('r')).summary, 'stage', 'a conflict does not expose an uncommitted version');
      },
    }],
  });
  t.after(() => server.close());
  const store = server.stores.get(definition.id)!;
  store.replaceAll({ ItonamiReviewItem: [{ reviewId: 'r', summary: 'before' }] });
  const client = createClient(server.url, definition.rid, async () => token);
  await assert.rejects(client(mainAction).applyAction({}), { statusCode: 500, errorName: 'StagedActionExecutionFailed' });
  assert.equal(store.get(review.apiName, 'r')!.summary, 'before');
  assert.equal(store.get(review.apiName, 'private'), undefined);

  conflict = true;
  const pending = client(mainAction).applyAction({});
  await Promise.race([prepared.promise, pending.then(() => assert.fail('Action finished before the conflict check'))]);
  store.commit([{ type: 'modifyObject', objectType: review.apiName, primaryKey: 'r', values: { summary: 'new commit' } }]);
  finish.resolve();
  await assert.rejects(pending, { statusCode: 409, errorName: 'OntologyTransactionConflict' });
  assert.equal(store.get(review.apiName, 'r')!.summary, 'new commit');
  assert.equal(store.get(review.apiName, 'private'), undefined);
});
