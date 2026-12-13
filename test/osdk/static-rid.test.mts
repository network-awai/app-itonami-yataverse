import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient } from '@osdk/client';
import { objectRid, parseObjectRid } from '../../src/osdk/query.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertBatchReads, assertRidReads, batchRows, batchType, ridRows, ridTypes } from '../foundry/static-rid.mts';
import { deleteProbe } from './load.mts';

test('static RID reads retain fully qualified types and distinct objects across pages', { timeout: 8000 }, async t => {
  const token = randomBytes(32).toString('base64url');
  const base = deleteProbe();
  const names = [...ridTypes, batchType.apiName];
  const objectTypes = Object.fromEntries(names.map(apiName => [apiName, { ...base.objectTypes.ProbeItem, apiName }]));
  const model = { ...base, objectTypes, actionTypes: {}, links: [] };
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll(Object.fromEntries(names.map(name => [name, name === batchType.apiName ? batchRows : ridRows(name)])));
  const client = createClient(server.url, model.rid, async () => token);
  await assertRidReads(client);
  await assertBatchReads(client);
});

test('RID parsing keeps dots in scalar keys and rejects malformed or foreign identities', () => {
  const model = deleteProbe();
  const qualified = 'ProbeItem.Flight';
  model.objectTypes[qualified] = { ...model.objectTypes.ProbeItem, apiName: qualified };
  for (const type of ['ProbeItem', qualified]) {
    for (const pk of [0, -1.75, 1.25e+25, true, false, '', '7.5', '.%22."日本語".']) {
      assert.deepEqual(parseObjectRid(model, objectRid(model, type, pk)), { type, pk });
    }
  }
  const prefix = objectRid(model, qualified, 1).slice(0, -1);
  for (const suffix of ['%', '1e999', 'null', '%5B1%5D', '%7B%7D', '%22open']) {
    assert.equal(parseObjectRid(model, prefix + suffix), undefined);
  }
  assert.equal(parseObjectRid(model, objectRid({ ...model, id: 'other' }, qualified, 'key')), undefined);
  assert.equal(parseObjectRid(model, objectRid(model, 'NotInSchema', 1)), undefined);
});
