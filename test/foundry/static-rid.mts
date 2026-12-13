import assert from 'node:assert/strict';
import type { Client } from '@osdk/client';
import {
  __EXPERIMENTAL__NOT_SUPPORTED_YET__fetchOneByRid as one,
  __EXPERIMENTAL__NOT_SUPPORTED_YET__fetchPageByRid as page,
} from '@osdk/api/unstable';

export const ridTypes = ['Fleet.ops.ProbeItem', 'Fleet.other.ProbeItem', 'Fleet'];
const ridKey = 'asset.3/α.%22';
export const ridRows = (apiName: string) => [ridKey, 'second'].map(itemId => ({ itemId, label: apiName + '/' + itemId }));

export async function assertRidReads(client: Client) {
  const ids: string[] = [];
  const expected = [];
  for (const apiName of ridTypes) {
    const type = { type: 'object', apiName } as const;
    const rows = await client(type).fetchPage({ $includeRid: true });
    assert.equal(rows.data.length, 2);
    for (const row of rows.data) {
      const rid = row.$rid;
      assert.ok(rid);
      const loaded = await client(one).fetchOneByRid(type, rid, { $includeRid: true });
      assert.deepEqual([loaded.$apiName, loaded.$primaryKey, loaded.$rid, Reflect.get(loaded, 'label')],
        [apiName, row.$primaryKey, rid, apiName + '/' + row.$primaryKey]);
      ids.push(rid);
      expected.push([apiName, row.$primaryKey, rid]);
    }
    const pair = rows.data.map(row => row.$rid!);
    const typed = await client(page).fetchPageByRid(type, [...pair, ...pair], { $includeRid: true });
    assert.deepEqual(typed.data.map(row => row.$rid).sort(), pair.sort());
    assert.equal(Number(typed.totalCount), 2);
  }
  assert.equal(new Set(ids).size, 6);
  const actual = [];
  const load = (token?: string) => client(page).fetchPageByRidNoType([...ids, ...ids], {
    $pageSize: 2, $nextPageToken: token, $includeRid: true, $select: ['label'],
  });
  let token: string | undefined;
  do {
    const result = await load(token);
    assert.equal(result.data.length, 2);
    assert.equal(Number(result.totalCount), expected.length);
    for (const row of result.data) {
      assert.equal(Reflect.get(row, 'label'), row.$apiName + '/' + row.$primaryKey);
      actual.push([row.$apiName, row.$primaryKey, row.$rid]);
    }
    token = result.nextPageToken;
    assert.ok(actual.length <= expected.length);
  } while (token);
  assert.deepEqual(actual.sort(), expected.sort());
}

export const batchType = { type: 'object', apiName: 'Batch' } as const;
export const batchRows = Array.from({ length: 513 }, (_, i) => ({
  itemId: 'batch.' + i.toString().padStart(4, '0'), label: 'Row ' + i,
}));

export async function assertBatchReads(client: Client) {
  const source = await client(batchType).fetchPage({ $includeRid: true, $pageSize: batchRows.length });
  const ids = source.data.map(row => row.$rid!);
  assert.equal(new Set(ids).size, batchRows.length);
  assert.ok(JSON.stringify(ids).length > 32 * 1024);
  for (const size of [128, 129, ids.length]) {
    const selected = ids.slice(0, size);
    for (const typed of [true, false]) {
      const load = (token?: string) => {
        const options = { $includeRid: true, $pageSize: 128, $nextPageToken: token } as const;
        return typed ? client(page).fetchPageByRid(batchType, selected, options)
          : client(page).fetchPageByRidNoType(selected, options);
      };
      const seen: string[] = [];
      let token: string | undefined;
      do {
        const result = await load(token);
        assert.equal(Number(result.totalCount), size);
        assert.equal(result.data.length, Math.min(128, size - seen.length));
        seen.push(...result.data.map(row => row.$rid!));
        token = result.nextPageToken;
        assert.equal(Boolean(token), seen.length < size);
      } while (token);
      assert.deepEqual(seen, selected);
    }
  }
  return ids;
}
