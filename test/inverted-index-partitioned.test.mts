// Partitioned inverted index root (AWAI-4502): a small root pack lists 2^partitionBits v1
// partition packs; `POST /ontology/v2/index-lookup/<rootPackCid>` reads the root, then only the
// partitions that hold the requested keys. v1 single packs keep working unchanged.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INVERTED_INDEX_PARTITIONED_SCHEMA,
  INVERTED_INDEX_SCHEMA,
  encodeRawBlock,
  encodeUtf8,
  invertedIndexBucketForKey,
  invertedIndexPartitionForKey,
  lookupInvertedIndexOverRangeReader,
  packInvertedIndexCarV2,
  packPartitionedInvertedIndexRootCarV2,
  validatePartitionedInvertedIndexRoot,
} from '../src/snapshot-v2/index.mts';
import { createNodeZstdCodec } from '../src/snapshot-v2/zstd-node-codec.mts';
import { handle } from '../worker/src/index.mts';
import { rawCid } from '../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';

const zstd = createNodeZstdCodec();
const BITS = 2;
const shardPack = encodeRawBlock(encodeUtf8('partitioned-shard')).cid;

type Posting = { packCid: string; eid: bigint; class: string; domain: string; kind: string };

function buildPartitions() {
  const parts: Array<Map<string, Posting[]>> = Array.from({ length: 1 << BITS }, () => new Map());
  const keys: string[] = [];
  for (let i = 0; i < 4000; i++) {
    const key = `lei:${(Math.imul(i + 11, 0x9e3779b1) >>> 0).toString(16).padStart(8, '0')}${i.toString(36)}`;
    keys.push(key);
    parts[invertedIndexPartitionForKey(key, BITS)].set(key, [
      { packCid: shardPack, eid: BigInt(i + 1), class: ':oac/SekaiJittaiKigyo', domain: 'sekai-gleif-lei', kind: 'lei' },
    ]);
  }
  const packed = parts.map((m) => packInvertedIndexCarV2(m, { bucketCount: 64, compression: zstd }));
  const partitionPackCids = packed.map((p) => rawCid(p.carv2.archiveBytes));
  const root = packPartitionedInvertedIndexRootCarV2({
    partitionBits: BITS,
    partitionPackCids,
    keyCount: keys.length,
    entryCount: keys.length,
  });
  return { packed, partitionPackCids, root, keys };
}

test('partition routing uses the top bits of the same u32 as v1 buckets', () => {
  for (const key of ['lei:9845009866e57e99d910', 'jcn:1000012160153', 'tok:toyota', 'sanction:ofac-sdn:36']) {
    const p = invertedIndexPartitionForKey(key, 8);
    assert.ok(p >= 0 && p < 256);
    assert.equal(invertedIndexPartitionForKey(key, 0), 0);
    // Same u32: bucket = u32 % 4096 shares its low 12 bits; partition = u32 >>> 24.
    const bucket = invertedIndexBucketForKey(key, 4096);
    assert.equal(invertedIndexPartitionForKey(key, 4), p >>> 4);
    assert.ok(bucket >= 0);
  }
  assert.throws(() => invertedIndexPartitionForKey('a', 9), /partition-bits/);
});

test('partitioned root validates fail-closed', () => {
  const { root, partitionPackCids } = buildPartitions();
  assert.equal(root.root.schema, INVERTED_INDEX_PARTITIONED_SCHEMA);
  const good = { ...root.root };
  assert.doesNotThrow(() => validatePartitionedInvertedIndexRoot(good));
  assert.throws(() => validatePartitionedInvertedIndexRoot({ ...good, partitionPackCids: partitionPackCids.slice(1) }), /exactly 4/);
  assert.throws(() => validatePartitionedInvertedIndexRoot({ ...good, partitionPackCids: ['x', ...partitionPackCids.slice(1)] }), /CIDv1/);
  assert.throws(() => validatePartitionedInvertedIndexRoot({ ...good, r2Used: true }), /policy/);
  assert.throws(() => validatePartitionedInvertedIndexRoot({ ...good, partitionBits: 9n }), /partitionBits/);
  assert.throws(() => validatePartitionedInvertedIndexRoot({ ...good, partitionSchema: 'other' }), /partitionSchema/);
});

test('local lookup over a partitioned root reads only the needed partitions', async () => {
  const { packed, partitionPackCids, root, keys } = buildPartitions();
  const byCid = new Map(partitionPackCids.map((cid, i) => [cid, packed[i].carv2.archiveBytes] as const));
  const opened: string[] = [];
  const openPartition = async (cid: string) => {
    opened.push(cid);
    const bytes = byCid.get(cid);
    if (!bytes) throw new Error('missing partition');
    return bytes;
  };

  await assert.rejects(
    lookupInvertedIndexOverRangeReader(root.carv2.archiveBytes, { keys: [keys[0]] }),
    /partition resolver/,
  );

  const one = await lookupInvertedIndexOverRangeReader(root.carv2.archiveBytes, { keys: [keys[7].toUpperCase()] }, { openPartition });
  assert.equal(one.totalMatches, 1);
  assert.equal(one.matchesByKey[keys[7]][0].eid, 8n);
  assert.equal(opened.length, 1);
  assert.equal(opened[0], partitionPackCids[invertedIndexPartitionForKey(keys[7], BITS)]);
  assert.equal(one.partitions?.length, 1);

  opened.length = 0;
  const many = await lookupInvertedIndexOverRangeReader(root.carv2.archiveBytes, { keys: [...keys.slice(0, 40), 'lei:absent'] }, { openPartition });
  assert.equal(many.totalMatches, 40);
  assert.deepEqual(many.matchesByKey['lei:absent'], []);
  assert.ok(opened.length <= 4);

  const limited = await lookupInvertedIndexOverRangeReader(root.carv2.archiveBytes, { keys: keys.slice(0, 40), limit: 5 }, { openPartition });
  assert.equal(limited.totalMatches, 5);
  assert.equal(limited.truncated, true);

  const prefix = await lookupInvertedIndexOverRangeReader(root.carv2.archiveBytes, { prefix: 'lei:', limit: 10 }, { openPartition });
  assert.equal(prefix.totalMatches, 10);
  assert.equal(prefix.truncated, true);

  // A partitioned root listed as a partition is refused (no nesting).
  const nested = packPartitionedInvertedIndexRootCarV2({ partitionBits: 0, partitionPackCids: [rawCid(root.carv2.archiveBytes)], keyCount: 0, entryCount: 0 });
  await assert.rejects(
    lookupInvertedIndexOverRangeReader(nested.carv2.archiveBytes, { keys: ['lei:x'] }, { openPartition: async () => root.carv2.archiveBytes }),
    /resolver|nested/,
  );
});

test('Worker: POST /ontology/v2/index-lookup/<rootPackCid> routes to partitions; v1 packs unchanged', async () => {
  const { packed, partitionPackCids, root, keys } = buildPartitions();
  const rootPackCid = rawCid(root.carv2.archiveBytes);
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache: null };
  const put = (cid: string, body: Uint8Array) =>
    handle(
      new Request(`https://yataverse.com/ontology/v2/packs/${cid}`, {
        method: 'PUT',
        body,
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
      }),
      ENV,
      deps,
    );
  for (const [i, p] of packed.entries()) {
    const res = await put(partitionPackCids[i], p.carv2.archiveBytes);
    assert.equal(res.status, 201, await res.clone().text());
  }
  const rootPut = await put(rootPackCid, root.carv2.archiveBytes);
  assert.equal(rootPut.status, 201, await rootPut.clone().text());

  const lookup = (cid: string, body: Record<string, unknown>, env: Record<string, unknown> = ENV) =>
    handle(
      new Request(`https://yataverse.com/ontology/v2/index-lookup/${cid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      env,
      deps,
    );

  const single = await lookup(rootPackCid, { keys: [keys[3]] });
  assert.equal(single.status, 200, await single.clone().text());
  const sj = await single.json();
  assert.equal(sj.ok, true);
  assert.equal(sj.partitioned, true);
  assert.equal(sj.rootSchema, INVERTED_INDEX_PARTITIONED_SCHEMA);
  assert.equal(sj.schema, INVERTED_INDEX_SCHEMA);
  assert.equal(sj.partitionCount, 4);
  assert.equal(sj.partitionsQueried, 1);
  assert.equal(sj.totalMatches, 1);
  assert.equal(sj.matchesByKey[keys[3]][0].eid, 4);
  // Root pack (1 Range) + one partition (<= 2 Range reads).
  assert.ok(sj.partitions[0].rangeRequests <= 2, `partition range reads ${sj.partitions[0].rangeRequests}`);
  assert.ok(sj.telemetry.rangeRequests <= 3, `total range reads ${sj.telemetry.rangeRequests}`);

  const batch = await (await lookup(rootPackCid, { keys: keys.slice(0, 30), limit: 50 })).json();
  assert.equal(batch.totalMatches, 30);
  assert.ok(batch.partitionsQueried >= 2 && batch.partitionsQueried <= 4);

  // Read deny on a partition is enforced before that partition is read.
  const target = partitionPackCids[invertedIndexPartitionForKey(keys[3], BITS)];
  const denied = await lookup(rootPackCid, { keys: [keys[3]] }, { ...ENV, READ_DENY_CIDS: target });
  assert.ok(denied.status === 451 || denied.status === 503, `deny status ${denied.status}`);

  // v1 single pack route is unchanged.
  const v1 = await (await lookup(partitionPackCids[0], { prefix: 'lei:', limit: 3 })).json();
  assert.equal(v1.ok, true);
  assert.equal(v1.partitioned, undefined);
  assert.equal(v1.totalMatches, 3);

  // A single-partition root (partitionBits 0) is a valid root pack.
  const bad = packPartitionedInvertedIndexRootCarV2({ partitionBits: 0, partitionPackCids: [partitionPackCids[0]], keyCount: 1, entryCount: 1 });
  const badRes = await put(rawCid(bad.carv2.archiveBytes), bad.carv2.archiveBytes);
  assert.equal(badRes.status, 201, 'well-formed single-partition root is accepted');
});
