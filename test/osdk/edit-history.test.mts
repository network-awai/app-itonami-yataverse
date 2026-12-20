import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPlatformClient } from '@osdk/client';
import { getEditsHistory } from 'osdk-ontologies-293/v2/ObjectTypeV2';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { actionTypeRid } from '../../src/osdk/actions.mts';
import { deleteProbe } from './load.mts';

test('official ObjectType edit history tracks atomic edits across journal replay, scenarios and restart', async t => {
  const root = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  mkdirSync(root, { recursive: true });
  const dataDir = mkdtempSync(path.join(root, 'history-'));
  const model = deleteProbe(), token = randomUUID(), userId = randomUUID();
  const type = 'ProbeItem', create = 'create-probe-item', modify = 'rename-probe-item';
  model.actionTypes[modify] = {
    apiName: modify, displayName: 'Rename', criteria: [], parameterOrdering: ['item', 'label'],
    parameters: { item: { dataType: { type: 'object', objectTypeApiName: type }, required: true },
      label: { dataType: { type: 'string' }, required: true } },
    rules: [{ type: 'modifyObject', objectType: type, objectParameter: 'item',
      propertyValues: { label: { type: 'parameterId', parameterId: 'label' } } }],
  };
  const open = (editHistoryUserId = userId) => startOsdkServer({ models: [model], token, dataDir, seed: false, editHistoryUserId });
  let server = await open();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const read = (body: Parameters<typeof getEditsHistory>[3] = {}, scenarioRid?: string) =>
    getEditsHistory(createPlatformClient(server.url, async () => token), model.rid, type, body, { scenarioRid });
  const write = async (suffix: string, body: unknown, status = 200) => {
    const result = await fetch(new URL('/api/v2/ontologies/' + model.rid + suffix, server.url), {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const value = await result.json();
    assert.equal(result.status, status, JSON.stringify(value));
    return value;
  };
  const add = '/actions/' + create;
  const params = (itemId: string) => ({ parameters: { itemId, label: 'first', weight: 3 } });
  await write(add + '/apply', { ...params('a'), options: { mode: 'VALIDATE_ONLY' } });
  assert.deepEqual((await read()).data, []);
  await write(add + '/applyBatch', { requests: [params('a'), params('b')] });
  await write(add + '/applyBatch', { requests: [params('rollback'), params('a')] }, 409);
  const first = await read({ pageSize: 1, sortOrder: 'oldest_first' });
  assert.ok(first.nextPageToken);
  assert.deepEqual(first.data[0].objectPrimaryKey, { itemId: { type: 'stringValue', value: 'a' } });
  assert.equal(first.data[0].userId, userId);
  assert.equal(first.data[0].actionTypeRid, actionTypeRid(model, create));
  const second = await read({ pageSize: 1, sortOrder: 'oldest_first', pageToken: first.nextPageToken });
  assert.equal(second.data[0].objectPrimaryKey.itemId.value, 'b');
  assert.equal(second.nextPageToken, undefined);
  await assert.rejects(read({ pageSize: 1, pageToken: first.nextPageToken }), { statusCode: 400 });
  const updatePath = '/actions/' + modify + '/applyWithOverrides?idempotencyKey=' + randomUUID();
  const update = { request: { parameters: { item: 'a', label: 'second' } }, overrides: { uniqueIdentifierLinkIdValues: {} } };
  const applied = await write(updatePath, update);
  assert.ok(applied.operationId);
  await write(updatePath, update, 409);
  await assert.rejects(read({ pageSize: 1, sortOrder: 'oldest_first', pageToken: first.nextPageToken }), { statusCode: 400 });
  const delta = await read({ filters: { type: 'operationIdsFilter', operationIds: [applied.operationId] } });
  assert.equal(delta.data.length, 1);
  assert.deepEqual(delta.data[0].edit, { type: 'modifyEdit', previousProperties: { label: 'first' },
    properties: { label: 'second' }, includesAllPreviousValues: false });
  const { scenarioRid } = await write('/scenarios/create?preview=true', {});
  await write(add + '/apply?scenarioRid=' + scenarioRid, params('draft'));
  await write('/actions/delete-probe-item/apply', { parameters: { objectToDeleteParameter: 'a' } });
  const result = await read({ objectPrimaryKey: { itemId: { type: 'stringValue', value: 'a' } }, includeAllPreviousProperties: true });
  assert.deepEqual(result.data.map(r => r.edit.type), ['deleteEdit', 'modifyEdit', 'createEdit']);
  assert.deepEqual(result.data[0].edit, { type: 'deleteEdit', previousProperties: { itemId: 'a', label: 'second', weight: 3 } });
  assert.deepEqual(result.data[1].edit, { type: 'modifyEdit', previousProperties: params('a').parameters,
    properties: { label: 'second' }, includesAllPreviousValues: true });
  const full = await read();
  assert.equal(full.data.length, 4);
  assert.equal((await read({ filters: { type: 'timestampFilter', endTime: first.data[0].timestamp } })).data.length, 0);
  assert.deepEqual(await read({ filters: { type: 'timestampFilter', startTime: first.data[0].timestamp } }), full);
  await assert.rejects(read({ objectPrimaryKey: { itemId: { type: 'integerValue', value: 1 } } }), { statusCode: 400 });
  await assert.rejects(read({ pageSize: 0 }), { statusCode: 400 });
  const journal = new OntologyStore(model, dataDir);
  assert.equal(journal.load({ readOnly: true }), true);
  assert.equal(journal.editHistory.flatMap(b => b.changes).length, 4);
  await server.close();
  server = await open();
  assert.deepEqual(await read(), full);
  const draft = await read({}, scenarioRid);
  assert.deepEqual(draft.data.map(r => r.objectPrimaryKey.itemId.value), ['draft']);
  await server.close();
  server = await open(randomUUID());
  assert.deepEqual((await read()).data, []);
});
