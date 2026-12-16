import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { handle } from '../worker/src/index.mts';
import {
  B2RangeError,
  B2RangeReader,
  HEADER_B2_BYTES_READ,
  HEADER_B2_RANGE_REQUESTS,
  HEADER_EDGE_CACHE_HITS,
  HEADER_EDGE_CACHE_MISSES,
  HEADER_PACK_TOTAL_BYTES,
  MAX_PREFETCH_WINDOW_BYTES,
  MemoryEdgeSegmentCache,
  createCloudflareEdgeSegmentCache,
  edgeSegmentCacheUrl,
  parsePrefetchWindowBytes,
} from '../worker/src/b2-range.mts';
import { rawCid } from '../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import { verifyReceipt, envelopeFromJson } from '../src/receipt.mts';
import {
  COMPRESSED_PAGE_ENVELOPE_SCHEMA,
  CidLink,
  ExactF64,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  packCarV2,
  sealPrivateSnapshotV2,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../src/snapshot-v2/index.mts';
import { createNodeZstdCodec } from '../src/snapshot-v2/zstd-node-codec.mts';
import { ENV, NOW, RECEIPT_KEY, TOKEN, dataKeys, fakeStore, sha } from './worker-fixtures.mts';

const SCHEMA_CID = new CidLink(
  'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
  ':cid/ontology',
);

function buildDataset(entityCount: number, prefix = 'mod'): {
  entities: EntityRecord[];
  edges: EdgeRecord[];
} {
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8(`${prefix}-source-template`)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= entityCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 5 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `${prefix}.${String(i).padStart(5, '0')}`,
      domain: `dom-${i % 8}`,
      relPath: `lang/dom-${i % 8}/${prefix}-${i}.kotoba`,
      byteSize: BigInt(i * 100),
      lineCount: BigInt(10 + (i % 40)),
      symbolCount: BigInt(1 + (i % 10)),
      exportCount: BigInt(i % 4),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
    if (i + 2 <= entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 2) });
    }
  }
  return { entities, edges };
}

function makeKey32(seed: number): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = (seed * 37 + i * 19) & 0xff;
  return out;
}

// ── 1. B2RangeReader unit & fail-closed fault-injection tests ────────────────

test('B2RangeReader: coalescing prefetch, cache hits, env clamping, and fail-closed fault rejection', async () => {
  assert.equal(parsePrefetchWindowBytes(undefined), 65_536);
  assert.equal(parsePrefetchWindowBytes('0'), 0);
  assert.equal(parsePrefetchWindowBytes('-10'), 0);
  assert.equal(parsePrefetchWindowBytes('not-a-number'), 0);
  assert.equal(parsePrefetchWindowBytes('999999999'), MAX_PREFETCH_WINDOW_BYTES);
  assert.equal(parsePrefetchWindowBytes('16384'), 16_384);

  const payload = new Uint8Array(200_000);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 13 + 7) & 0xff;

  let rangeCalls = 0;
  let headCalls = 0;
  const goodAdapter = {
    async head() {
      headCalls += 1;
      return new Response(null, { status: 200, headers: { 'content-length': String(payload.length) } });
    },
    async getRange(start: number, end: number) {
      rangeCalls += 1;
      const slice = payload.subarray(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          'content-range': `bytes ${start}-${end}/${payload.length}`,
          'content-length': String(slice.length),
        },
      });
    },
  };

  // Prefetch 64 KiB coalesces adjacent reads with 1 initial probe and cache hits
  const reader = await B2RangeReader.open(goodAdapter, { prefetchWindowBytes: 65_536 });
  assert.equal(reader.size, payload.length);
  assert.equal(headCalls, 0);
  assert.equal(rangeCalls, 1);

  const a = await reader.readRange(0, 51);
  const b = await reader.readRange(51, 4096);
  assert.deepEqual(a, payload.subarray(0, 51));
  assert.deepEqual(b, payload.subarray(51, 51 + 4096));
  assert.equal(rangeCalls, 1, 'adjacent reads inside prefetch window must hit cache');
  assert.equal(reader.telemetry().cacheHits, 2);

  // Spanning across prefetch boundary only fetches the uncached tail
  const span = await reader.readRange(65_000, 1000);
  assert.deepEqual(span, payload.subarray(65_000, 66_000));
  assert.equal(rangeCalls, 2);

  // Prefetch = 0 uses HEAD to learn size, then exact range reads
  headCalls = 0;
  rangeCalls = 0;
  const noPrefetch = await B2RangeReader.open(goodAdapter, { prefetchWindowBytes: 0 });
  assert.equal(headCalls, 1);
  assert.equal(rangeCalls, 0);
  const tail = await noPrefetch.readRange(199_900, 100);
  assert.deepEqual(tail, payload.subarray(199_900, 200_000));
  assert.equal(rangeCalls, 1);
  assert.equal(noPrefetch.telemetry().bytesRead, 100);

  // Fail-closed: non-206 (200) refused
  await assert.rejects(
    () => B2RangeReader.open({
      async head() { return new Response(null, { status: 200 }); },
      async getRange() { return new Response(payload, { status: 200 }); },
    }),
    (e: unknown) => e instanceof B2RangeError && e.status === 502 && e.code === 'b2-range-non-206',
  );

  // Fail-closed: malformed Content-Range refused
  await assert.rejects(
    () => B2RangeReader.open({
      async head() { return new Response(null, { status: 200 }); },
      async getRange() { return new Response(payload.subarray(0, 10), { status: 206, headers: { 'content-range': 'items 0-9/100' } }); },
    }),
    (e: unknown) => e instanceof B2RangeError && e.status === 502 && e.code === 'b2-range-malformed-content-range',
  );

  // Fail-closed: truncated body refused
  await assert.rejects(
    () => B2RangeReader.open({
      async head() { return new Response(null, { status: 200 }); },
      async getRange(s, e) {
        return new Response(payload.subarray(s, s + 5), {
          status: 206,
          headers: { 'content-range': `bytes ${s}-${e}/${payload.length}` },
        });
      },
    }),
    (e: unknown) => e instanceof B2RangeError && e.status === 502 && e.code === 'b2-range-truncated-response',
  );

  // Fail-closed: oversized body refused
  await assert.rejects(
    () => B2RangeReader.open({
      async head() { return new Response(null, { status: 200 }); },
      async getRange(s, e) {
        return new Response(payload.subarray(0, e - s + 100), {
          status: 206,
          headers: { 'content-range': `bytes ${s}-${e}/${payload.length}` },
        });
      },
    }, { prefetchWindowBytes: 1024 }),
    (e: unknown) => e instanceof B2RangeError && e.status === 502 && e.code === 'b2-range-oversized-response',
  );

  // Fail-closed: maxSubrequests budget enforced
  const tightSub = await B2RangeReader.open(goodAdapter, { prefetchWindowBytes: 1024, maxSubrequests: 1 });
  await assert.rejects(
    () => tightSub.readRange(50_000, 100),
    (e: unknown) => e instanceof B2RangeError && e.status === 422 && e.code === 'b2-range-subrequest-limit-exceeded',
  );

  // Fail-closed: maxBytesRead budget enforced
  const tightBytes = await B2RangeReader.open(goodAdapter, { prefetchWindowBytes: 1024, maxBytesRead: 2048 });
  await assert.rejects(
    () => tightBytes.readRange(50_000, 4096),
    (e: unknown) => e instanceof B2RangeError && e.status === 422 && e.code === 'b2-range-bytes-limit-exceeded',
  );
});

// ── 2. >25,000-fact public snapshot/v2 end-to-end over B2 Range ──────────────

test('Public snapshot/v2 (>25,000 facts & >8 MiB pack): PUT + manifest + pointLookup (<15% read) + projectColumns + rangeScan + traverse2Hop + SQL over B2 Range', async () => {
  // 3,800 entities * 12 attrs + 7,597 edges = 53,197 facts and >8 MiB CARv2 pack
  // (lifting BOTH snapshot/v1 ceilings: 10,000 facts AND 8 MiB!)
  const { entities, edges } = buildDataset(3800, 'scale');
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: {
      includeColumnDag: true,
      includePagedCsr: true,
      prollyPageSize: 128,
      columnPageSize: 512,
      csrPageSize: 512,
    },
  });
  const archive = written.carv2.archiveBytes;
  const packCid = rawCid(archive);
  assert.ok(written.manifest.stats.factCount > 25_000n, `expected >25,000 facts, got ${written.manifest.stats.factCount}`);
  assert.ok(archive.length > 8 * 1024 * 1024, `expected >8 MiB pack, got ${archive.length} bytes`);

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  // 1. PUT /ontology/v2/packs/<packCid>
  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': CAR_CONTENT_TYPE,
      },
    }),
    ENV,
    deps,
  );
  assert.equal(putRes.status, 201, await putRes.clone().text());
  const putJson = await putRes.json();
  assert.equal(putJson.ok, true);
  assert.equal(putJson.packCid, packCid);
  assert.equal(putJson.manifestCid, written.manifestCid);
  assert.equal(putJson.private, false);
  assert.equal(putJson.bytes, archive.length);
  assert.ok(putJson.stats.factCount > 25_000);
  assert.equal(putJson.verified, true);
  // Verify signed Ed25519 receipt
  const verifiedReceipt = await verifyReceipt(envelopeFromJson(putJson.receipt), RECEIPT_KEY.keys);
  assert.equal(verifiedReceipt.size, archive.length);

  // Confirm B2 PUT + HEAD + Range readback in s.log
  const putB2Logs = s.log.filter((r) => r.path === `/bucket/ipld/snapshot-v2-packs/${packCid}`);
  assert.ok(putB2Logs.some((r) => r.method === 'PUT'));
  assert.ok(putB2Logs.some((r) => r.method === 'HEAD'));
  assert.ok(putB2Logs.some((r) => r.method === 'GET' && r.range === 'bytes=0-50'));

  // 2. GET /ontology/v2/manifest/<packCid>
  const logStartManifest = s.log.length;
  const manifestRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`),
    ENV,
    deps,
  );
  assert.equal(manifestRes.status, 200);
  const manifestJson = await manifestRes.json();
  assert.equal(manifestJson.ok, true);
  assert.equal(manifestJson.manifestCid, written.manifestCid);
  assert.equal(manifestJson.manifest.stats.factCount, Number(written.manifest.stats.factCount));
  assert.equal(manifestRes.headers.get(HEADER_PACK_TOTAL_BYTES), String(archive.length));
  assert.ok(Number(manifestRes.headers.get(HEADER_B2_RANGE_REQUESTS)) >= 1);
  assert.ok(Number(manifestRes.headers.get(HEADER_B2_BYTES_READ)) < archive.length * 0.25);

  const manifestLogs = s.log.slice(logStartManifest);
  assert.ok(manifestLogs.length > 0 && manifestLogs.every((r) => r.range !== null && r.range.startsWith('bytes=')));

  // HEAD /ontology/v2/manifest/<packCid>
  const headManifest = await handle(
    new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`, { method: 'HEAD' }),
    ENV,
    deps,
  );
  assert.equal(headManifest.status, 200);
  assert.equal(await headManifest.text(), '');

  // 3. POST /ontology/v2/query/<packCid> — pointLookup reads < 15% of totalPackBytes!
  const logStartPoint = s.log.length;
  const ptRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 1500 }),
    }),
    ENV,
    deps,
  );
  assert.equal(ptRes.status, 200);
  const ptJson = await ptRes.json();
  assert.equal(ptJson.ok, true);
  assert.equal(ptJson.result.found, true);
  assert.equal(ptJson.result.entity.eid, 1500);
  assert.equal(ptJson.result.entity.name, 'scale.01500');
  assert.equal(ptJson.result.entity.byteSize, 150_000);
  assert.equal(ptJson.telemetry.totalPackBytes, archive.length);
  assert.ok(
    ptJson.telemetry.bytesRead < ptJson.telemetry.totalPackBytes * 0.15,
    `expected pointLookup bytesRead < 15% of ${ptJson.telemetry.totalPackBytes}, got ${ptJson.telemetry.bytesRead}`,
  );
  assert.equal(ptRes.headers.get(HEADER_B2_BYTES_READ), String(ptJson.telemetry.bytesRead));
  assert.equal(ptRes.headers.get(HEADER_B2_RANGE_REQUESTS), String(ptJson.telemetry.rangeRequests));
  const ptLogs = s.log.slice(logStartPoint);
  assert.ok(ptLogs.length > 0 && ptLogs.every((r) => r.method === 'GET' && r.range?.startsWith('bytes=')));

  // 4. POST /ontology/v2/query/<packCid> — rangeScan (zone-map pruned)
  const rangeRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'rangeScan', lo: 100_000, hi: 101_000, preferColumnZoneMap: true }),
    }),
    ENV,
    deps,
  );
  assert.equal(rangeRes.status, 200);
  const rangeJson = await rangeRes.json();
  assert.equal(rangeJson.result.count, 10); // eids 1000..1009
  assert.equal(rangeJson.result.hits[0].eid, 1000);
  assert.equal(rangeJson.result.hits[9].eid, 1009);

  // 5. POST /ontology/v2/query/<packCid> — projectColumns (all 3,800 entities!)
  const projRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'projectColumns' }),
    }),
    ENV,
    deps,
  );
  assert.equal(projRes.status, 200);
  const projJson = await projRes.json();
  assert.equal(projJson.result.totalRows, 3800);
  assert.equal(projJson.result.rowCount, 3800);
  assert.equal(projJson.result.rows[0].name, 'scale.00001');
  assert.equal(projJson.result.rows[3799].name, 'scale.03800');
  assert.ok(projJson.telemetry.bytesRead < archive.length, 'column projection skips untouched views/columns');

  // 6. POST /ontology/v2/query/<packCid> — traverse2Hop over Paged CSR
  const csrRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'traverse2Hop', startEid: 500, relKind: ':kotoba/requires' }),
    }),
    ENV,
    deps,
  );
  assert.equal(csrRes.status, 200);
  const csrJson = await csrRes.json();
  assert.deepEqual(csrJson.result.reached, [501, 502, 503, 504]);

  // 7. POST /ontology/v2/sql/<packCid> — SQL over >25,000-fact & >8 MiB pack via B2 Range!
  const logStartSql = s.log.length;
  const sqlRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT eid, name, byte_size FROM entities WHERE byte_size >= @min_size ORDER BY eid ASC',
        params: { min_size: 379_500 },
        limit: 10,
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(sqlRes.status, 200, await sqlRes.clone().text());
  const sqlJson = await sqlRes.json();
  assert.equal(sqlJson.ok, true);
  assert.equal(sqlJson.manifestCid, written.manifestCid);
  assert.equal(sqlJson.basisCid, written.manifestCid);
  assert.equal(sqlJson.rowCount, 6); // eids 3795..3800
  assert.equal(sqlJson.rows[0].name, 'scale.03795');
  assert.equal(sqlJson.rows[5].name, 'scale.03800');
  assert.ok(Number(sqlRes.headers.get(HEADER_B2_RANGE_REQUESTS)) >= 1);
  assert.equal(sqlRes.headers.get(HEADER_PACK_TOTAL_BYTES), String(archive.length));
  const sqlLogs = s.log.slice(logStartSql);
  assert.ok(sqlLogs.length > 0 && sqlLogs.every((r) => r.method === 'GET' && r.range?.startsWith('bytes=')));

  // SQL JOIN with Paged CSR link table (`requires`) + zone-map pushdown
  const joinRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: `SELECT e.name AS src_name, r.dst_eid
              FROM CompatModule e
              INNER JOIN requires r ON e.eid = r.src_eid
              WHERE e.eid = 1
              ORDER BY r.dst_eid ASC`,
        eidRange: { lo: 1, hi: 25 },
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(joinRes.status, 200, await joinRes.clone().text());
  const joinJson = await joinRes.json();
  assert.equal(joinJson.rowCount, 2);
  assert.equal(joinJson.rows[0].src_name, 'scale.00001');
  assert.equal(joinJson.rows[0].dst_eid, 2);
  assert.equal(joinJson.rows[1].dst_eid, 3);
});

// ── 3. Fail-closed PUT validation ────────────────────────────────────────────

test('PUT /ontology/v2/packs & private-packs refuse invalid auth, CIDs, tampered blocks, missing index, and mismatched routes', async () => {
  const { entities, edges } = buildDataset(32, 'val');
  const pubSnap = writeSnapshotV2({ oacSchemaCid: SCHEMA_CID, entities, edges });
  const pubBytes = pubSnap.carv2.archiveBytes;
  const pubCid = rawCid(pubBytes);

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  // Missing auth -> 401
  const noAuth = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${pubCid}`, {
      method: 'PUT',
      body: pubBytes,
      headers: { 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(noAuth.status, 401);

  // Wrong Content-Type -> 415
  const badCt = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${pubCid}`, {
      method: 'PUT',
      body: pubBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/octet-stream' },
    }),
    ENV,
    deps,
  );
  assert.equal(badCt.status, 415);

  // CIDv0 packCid -> 400
  const cidv0 = await handle(
    new Request('https://yataverse.com/ontology/v2/packs/QmYjtig7VJQ6XsnUjqqJvj7QaMcCAwtrgNdahSiFofrE7o', {
      method: 'PUT',
      body: pubBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(cidv0.status, 400);

  // Tampered 1 bit in block payload (even with recomputed outer packCid) -> 400 :block/cid-mismatch
  const tampered = pubBytes.slice();
  tampered[pubSnap.carv2.entries[0].blockOffset] ^= 0x01;
  const tamperedCid = rawCid(tampered);
  const tamperedRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${tamperedCid}`, {
      method: 'PUT',
      body: tampered,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(tamperedRes.status, 400);
  assert.equal((await tamperedRes.json()).error, ':block/cid-mismatch');

  // CARv2 without 0x0401 index -> 400 carv2-index-required
  const noIdxCar = packCarV2([pubSnap.manifestCid], pubSnap.store.orderedBlocks(), { includeIndex: false });
  const noIdxCid = rawCid(noIdxCar.archiveBytes);
  const noIdxRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${noIdxCid}`, {
      method: 'PUT',
      body: noIdxCar.archiveBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(noIdxRes.status, 400);
  assert.equal((await noIdxRes.json()).error, 'carv2-index-required');

  // Public pack sent to private-packs -> 400
  const wrongRoute = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-packs/${pubCid}`, {
      method: 'PUT',
      body: pubBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(wrongRoute.status, 400);

  // Nothing stored in B2 across all refused PUTs
  assert.equal(dataKeys(s).length, 0);
});

// ── 4. Per-Page AEAD Private Packs & Private Queries ─────────────────────────

test('Per-Page AEAD private-packs & private-query: lazy page decrypt, auth refusal, tamper refusal, and server-side rangeScan refusal', async () => {
  const key = makeKey32(77);
  const wrongKey = makeKey32(88);
  const { entities, edges } = buildDataset(400, 'secret');
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 5n,
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: {
      includeColumnDag: true,
      includePagedCsr: true,
      prollyPageSize: 32,
      columnPageSize: 64,
      csrPageSize: 128,
    },
  });
  const archive = sealed.carv2.archiveBytes;
  const packCid = rawCid(archive);

  const readerToken = 'yv_priv_reader_0123456789abcdef';
  const badToken = 'yv_priv_reader_wrong_9876543210';
  const privEnv = {
    ...ENV,
    FOUNDRY_PRIVATE_SNAPSHOT_V2: JSON.stringify({
      [packCid]: [
        { subject: 'user-alice', clientId: 'awai-app', tokenSha256: sha(readerToken) },
      ],
    }),
    FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({
      [packCid]: Buffer.from(key).toString('base64url'),
    }),
  };

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  // Encrypted pack rejected on public PUT route
  const wrongPut = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    privEnv,
    deps,
  );
  assert.equal(wrongPut.status, 400);

  // PUT /ontology/v2/private-packs/<packCid> succeeds with receipt
  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    privEnv,
    deps,
  );
  assert.equal(putRes.status, 201, await putRes.clone().text());
  const putJson = await putRes.json();
  assert.equal(putJson.private, true);
  assert.equal(putJson.manifestCid, sealed.manifestCid);
  await verifyReceipt(envelopeFromJson(putJson.receipt), RECEIPT_KEY.keys);

  // Unauthorized: missing Authorization -> 401
  const noAuth = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 250 }),
    }),
    privEnv,
    deps,
  );
  assert.equal(noAuth.status, 401);

  // Unauthorized: wrong Bearer token -> 403
  const wrongReader = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${badToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 250 }),
    }),
    privEnv,
    deps,
  );
  assert.equal(wrongReader.status, 403);

  // Authorized pointLookup decrypts ONLY touched pages (< 15% of encrypted pages!)
  const logStart = s.log.length;
  const ptRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 250 }),
    }),
    privEnv,
    deps,
  );
  assert.equal(ptRes.status, 200, await ptRes.clone().text());
  const ptJson = await ptRes.json();
  assert.equal(ptJson.ok, true);
  assert.equal(ptJson.result.found, true);
  assert.equal(ptJson.result.entity.eid, 250);
  assert.equal(ptJson.result.entity.name, 'secret.00250');
  assert.equal(ptJson.result.entity.byteSize, 25_000);
  assert.ok(
    ptJson.privateStats.pagesDecrypted < ptJson.privateStats.totalEncryptedPages * 0.15,
    `expected < 15% encrypted pages decrypted, got ${ptJson.privateStats.pagesDecrypted}/${ptJson.privateStats.totalEncryptedPages}`,
  );
  assert.ok(Number(ptRes.headers.get(HEADER_B2_RANGE_REQUESTS)) >= 1);
  assert.ok(s.log.slice(logStart).every((r) => r.method === 'GET' && r.range?.startsWith('bytes=')));

  // Authorized traverse2Hop works lazily over encrypted CSR pages
  const hopRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'traverse2Hop', startEid: 100, relKind: ':kotoba/requires' }),
    }),
    privEnv,
    deps,
  );
  assert.equal(hopRes.status, 200);
  const hopJson = await hopRes.json();
  assert.deepEqual(hopJson.result.reached, [101, 102, 103, 104]);
  assert.ok(hopJson.privateStats.pagesDecrypted <= 4);

  // Server-side rangeScan on encrypted `:opaque-unordered` pack MUST fail closed with HTTP 400!
  const rangeRefused = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'rangeScan', lo: 10_000, hi: 20_000 }),
    }),
    privEnv,
    deps,
  );
  assert.equal(rangeRefused.status, 400);
  assert.equal((await rangeRefused.json()).error, ':kotobase.storage/opaque-unordered-range-refused');

  // Wrong key in FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS -> AEAD auth fails closed (502)
  const wrongKeyEnv = {
    ...privEnv,
    FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({
      [packCid]: Buffer.from(wrongKey).toString('base64url'),
    }),
  };
  const wrongKeyRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 250 }),
    }),
    wrongKeyEnv,
    deps,
  );
  assert.equal(wrongKeyRes.status, 502);
  assert.equal((await wrongKeyRes.json()).error, ':snapshot-v2/aead-auth-failed');

  // Tampered ciphertext bit in stored B2 private pack -> fails closed (502 :block/cid-mismatch)
  const b2Key = `ipld/snapshot-v2-private-packs/${packCid}`;
  const storedBytes = Buffer.from(s.objects.get(b2Key)!);
  const targetEntry = sealed.carv2.entries.find((e) => e.cid === sealed.directory[0].cipherCid)!;
  storedBytes[targetEntry.blockOffset + 10] ^= 0x01;
  s.objects.set(b2Key, storedBytes);

  const tamperedRead = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 250 }),
    }),
    privEnv,
    deps,
  );
  assert.equal(tamperedRead.status, 502);
  assert.equal((await tamperedRead.json()).error, ':block/cid-mismatch');

  // Re-wrapped tampered ciphertext (valid cipherCid, broken GCM tag / AAD) -> fails closed (502 :snapshot-v2/aead-auth-failed)
  const mutatedDirEntry = sealed.directory[0];
  const origCipherBlock = sealed.carv2.archiveBytes.subarray(
    targetEntry.blockOffset,
    targetEntry.blockOffset + targetEntry.blockLength,
  );
  // Decode and flip 1 byte of ciphertext, re-encode with valid new cipherCid & directory
  const blocksWithoutTarget = sealed.carv2.entries
    .filter((e) => e.cid !== mutatedDirEntry.cipherCid && e.cid !== sealed.directoryCid && e.cid !== sealed.manifestCid)
    .map((e) => ({
      cid: e.cid,
      bytes: sealed.carv2.archiveBytes.subarray(e.blockOffset, e.blockOffset + e.blockLength),
    }));
  const badNonceBlock = encodeDagCborBlock({
    schema: 'yataverse.snapshot-v2.encrypted-page/v1',
    algorithm: 'AES-256-GCM',
    nonce: crypto.randomBytes(12),
    ciphertext: new Uint8Array(origCipherBlock.length),
  });
  const newDirEntries = sealed.directory.map((d, idx) => [
    new CidLink(d.plaintextCid, ':cid/value'),
    new CidLink(idx === 0 ? badNonceBlock.cid : d.cipherCid, ':cid/value'),
    d.viewKind,
    d.pageIndex,
  ]);
  const newDir = encodeDagCborBlock({
    schema: 'yataverse.snapshot-v2.private-directory/v1',
    snapshot_epoch: sealed.manifest.privateDirectory.snapshotEpoch,
    entries: newDirEntries,
  });
  const newManifest = encodeDagCborBlock({
    ...sealed.manifest,
    privateDirectory: {
      ...sealed.manifest.privateDirectory,
      root: new CidLink(newDir.cid, ':cid/data-root'),
    },
  });
  const forgedCar = packCarV2(
    [newManifest.cid],
    [
      ...blocksWithoutTarget,
      { cid: badNonceBlock.cid, bytes: badNonceBlock.raw },
      { cid: newDir.cid, bytes: newDir.raw },
      { cid: newManifest.cid, bytes: newManifest.raw },
    ],
    { includeIndex: true },
  );
  const forgedPackCid = rawCid(forgedCar.archiveBytes);
  s.objects.set(`ipld/snapshot-v2-private-packs/${forgedPackCid}`, Buffer.from(forgedCar.archiveBytes));
  const forgedEnv = {
    ...ENV,
    FOUNDRY_PRIVATE_SNAPSHOT_V2: JSON.stringify({
      [forgedPackCid]: [{ subject: 'user-alice', clientId: 'awai-app', tokenSha256: sha(readerToken) }],
    }),
    FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({
      [forgedPackCid]: Buffer.from(key).toString('base64url'),
    }),
  };
  const aeadTamperRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-query/${forgedPackCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 1 }),
    }),
    forgedEnv,
    deps,
  );
  assert.equal(aeadTamperRes.status, 502);
  assert.equal((await aeadTamperRes.json()).error, ':snapshot-v2/aead-auth-failed');
});

// ── 5. READ_DENY_CIDS fail-closed 451 & 503 enforcement ──────────────────────

test('READ_DENY_CIDS returns 451 on manifest, query, sql, and PUT containing a denied CID (and 503 on malformed deny list)', async () => {
  const { entities, edges } = buildDataset(40, 'deny');
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true },
  });
  const archive = written.carv2.archiveBytes;
  const packCid = rawCid(archive);

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  // Store pack first when deny list is empty
  const okPut = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(okPut.status, 201);

  // Case A: deny packCid directly -> 451 before any B2 call
  const denyPackEnv = { ...ENV, READ_DENY_CIDS: packCid };
  const logBeforePackDeny = s.log.length;
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`), denyPackEnv, deps)).status, 451);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pointLookup', eid: 1 }),
  }), denyPackEnv, deps)).status, 451);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
  }), denyPackEnv, deps)).status, 451);
  assert.equal(s.log.length, logBeforePackDeny, 'denied packCid must never reach B2');

  // Case B: deny manifestCid (inner block) -> 451 on manifest, query, sql, AND fresh PUT!
  const denyManifestEnv = { ...ENV, READ_DENY_CIDS: written.manifestCid };
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`), denyManifestEnv, deps)).status, 451);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pointLookup', eid: 1 }),
  }), denyManifestEnv, deps)).status, 451);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
  }), denyManifestEnv, deps)).status, 451);

  const sFresh = fakeStore();
  const denyPut = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    denyManifestEnv,
    { fetchImpl: sFresh.fetchImpl, now: NOW },
  );
  assert.equal(denyPut.status, 451);
  assert.equal(dataKeys(sFresh).length, 0, 'PUT containing denied CID must not write to B2');

  // Case C: malformed READ_DENY_CIDS -> 503 fail-closed
  const badDenyEnv = { ...ENV, READ_DENY_CIDS: 'not-a-valid-cid' };
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`), badDenyEnv, deps)).status, 503);

  // Case D: missing pack -> 404; wrong method -> 405
  const absentCid = rawCid(Buffer.from('absent-snapshot-v2-pack'));
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/manifest/${absentCid}`), ENV, deps)).status, 404);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/packs/${absentCid}`, { method: 'GET' }), ENV, deps)).status, 405);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/query/${absentCid}`, { method: 'GET' }), ENV, deps)).status, 405);
  assert.equal((await handle(new Request(`https://yataverse.com/ontology/v2/sql/${absentCid}`, { method: 'GET' }), ENV, deps)).status, 405);
});

// ── 6. L0 Aligned-Segment Edge Cache + Fail-Closed READ_DENY_CIDS ────────────

test('L0 Aligned-Segment Edge Cache serves warm manifest/query/sql with 0 B2 subrequests and never bypasses READ_DENY_CIDS', async () => {
  const { entities, edges } = buildDataset(320, 'edge');
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 64, columnPageSize: 128, csrPageSize: 128 },
  });
  const archive = written.carv2.archiveBytes;
  const packCid = rawCid(archive);

  const s = fakeStore();
  const edgeCache = new MemoryEdgeSegmentCache();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache };

  // Store pack first
  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(putRes.status, 201);

  // Cold pointLookup populates aligned immutable 200 OK segments in EdgeSegmentCache
  const logBeforeCold = s.log.length;
  const coldPt = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 150 }),
    }),
    ENV,
    deps,
  );
  assert.equal(coldPt.status, 200);
  const coldPtJson = await coldPt.json();
  assert.equal(coldPtJson.result.found, true);
  assert.equal(coldPtJson.result.entity.name, 'edge.00150');
  assert.ok(Number(coldPt.headers.get(HEADER_B2_RANGE_REQUESTS)) >= 1);
  assert.ok(Number(coldPt.headers.get(HEADER_EDGE_CACHE_MISSES)) >= 1);
  assert.equal(Number(coldPt.headers.get(HEADER_EDGE_CACHE_HITS)), 0);
  assert.ok(s.log.length > logBeforeCold);

  // Verify synthetic immutable URL key format & Cache-Control header in EdgeSegmentCache
  const seg0Url = edgeSegmentCacheUrl(packCid, coldPtJson.telemetry.alignedSegmentBytes, 0);
  assert.equal(
    seg0Url,
    `https://pack-cache.yataverse.internal/v2/${packCid}/seg-${coldPtJson.telemetry.alignedSegmentBytes}/0`,
  );
  const cachedSeg0 = await edgeCache.match(seg0Url);
  assert.ok(cachedSeg0);
  assert.equal(cachedSeg0.status, 200);
  assert.equal(cachedSeg0.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  // Warm pointLookup -> ZERO B2 origin HTTP requests, edgeCacheHits > 0, edgeCacheMisses === 0!
  const logBeforeWarm = s.log.length;
  const warmPt = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 150 }),
    }),
    ENV,
    deps,
  );
  assert.equal(warmPt.status, 200);
  const warmPtJson = await warmPt.json();
  assert.deepEqual(warmPtJson.result, coldPtJson.result);
  assert.equal(Number(warmPt.headers.get(HEADER_B2_RANGE_REQUESTS)), 0, 'warm L0 hit must issue 0 B2 requests');
  assert.equal(Number(warmPt.headers.get(HEADER_B2_BYTES_READ)), 0, 'warm L0 hit must read 0 origin bytes');
  assert.ok(Number(warmPt.headers.get(HEADER_EDGE_CACHE_HITS)) >= 1);
  assert.equal(Number(warmPt.headers.get(HEADER_EDGE_CACHE_MISSES)), 0);
  assert.equal(s.log.length, logBeforeWarm, 'warm L0 hit must never touch fakeStore B2');

  // Warm manifest + SQL also reuse aligned segments
  const warmManifest = await handle(
    new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`),
    ENV,
    deps,
  );
  assert.equal(warmManifest.status, 200);
  assert.equal(Number(warmManifest.headers.get(HEADER_B2_RANGE_REQUESTS)), 0);
  assert.ok(Number(warmManifest.headers.get(HEADER_EDGE_CACHE_HITS)) >= 1);

  // Fail-closed READ_DENY_CIDS invariant: even when segments are warm in EdgeSegmentCache,
  // a denied packCid MUST return 451 BEFORE calling edgeCache.match or B2!
  let matchCallsDuringDeny = 0;
  const spyingCache = {
    async match(keyUrl: string) {
      matchCallsDuringDeny += 1;
      return edgeCache.match(keyUrl);
    },
    async put(keyUrl: string, res: Response) {
      return edgeCache.put(keyUrl, res);
    },
  };
  const denyPackEnv = { ...ENV, READ_DENY_CIDS: packCid };
  const deniedWarm = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 150 }),
    }),
    denyPackEnv,
    { ...deps, edgeCache: spyingCache },
  );
  assert.equal(deniedWarm.status, 451);
  assert.equal(matchCallsDuringDeny, 0, 'denied packCid must never even consult EdgeSegmentCache');

  // Denied inner manifestCid also fails closed with 451 even when segments are warm
  const denyManifestEnv = { ...ENV, READ_DENY_CIDS: written.manifestCid };
  const deniedInner = await handle(
    new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`),
    denyManifestEnv,
    deps,
  );
  assert.equal(deniedInner.status, 451);

  // Cloudflare Cache adapter smoke test with mock caches.default
  const cfBacking = new Map<string, Response>();
  const cfAdapter = createCloudflareEdgeSegmentCache({
    async match(req) {
      const k = typeof req === 'string' ? req : req.url;
      return cfBacking.get(k)?.clone();
    },
    async put(req, res) {
      const k = typeof req === 'string' ? req : req.url;
      cfBacking.set(k, res.clone());
    },
  });
  assert.ok(cfAdapter);
  await cfAdapter.put(seg0Url, new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
  const matched = await cfAdapter.match(seg0Url);
  assert.ok(matched);
  assert.deepEqual(new Uint8Array(await matched.arrayBuffer()), new Uint8Array([1, 2, 3]));
});

// ── 7. Worker Per-Page Zstd transparent decompression (pure-TS zstd-pure) ────

test('Worker routes transparently verify & decompress Per-Page Zstd packs via pure-TS zstd-pure and enforce maxDecompressedBytes fail-closed', async () => {
  const zstd = createNodeZstdCodec({ level: 3 });
  const { entities, edges } = buildDataset(400, 'zstd');
  const rawSnap = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 64, columnPageSize: 128, csrPageSize: 128 },
  });
  const compSnap = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 64, columnPageSize: 128, csrPageSize: 128 },
    compression: { compress: zstd.compress },
  });

  const archive = compSnap.carv2.archiveBytes;
  const packCid = rawCid(archive);
  assert.ok(
    archive.length < rawSnap.carv2.archiveBytes.length * 0.7,
    `expected Zstd pack (${archive.length}) significantly smaller than raw (${rawSnap.carv2.archiveBytes.length})`,
  );

  const s = fakeStore();
  const edgeCache = new MemoryEdgeSegmentCache();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache };

  // 1. PUT /ontology/v2/packs/<packCid> verifies every Zstd envelope fail-closed before storing
  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(putRes.status, 201, await putRes.clone().text());
  const putJson = await putRes.json();
  assert.equal(putJson.ok, true);
  assert.ok(putJson.compressedBlocks > 0, 'PUT response must report compressedBlocks > 0');

  // 2. GET /ontology/v2/manifest/<packCid>
  const manifestRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/manifest/${packCid}`),
    ENV,
    deps,
  );
  assert.equal(manifestRes.status, 200);
  const manifestJson = await manifestRes.json();
  assert.equal(manifestJson.manifest.compression.mode, 'per-page-zstd');
  assert.equal(manifestJson.manifest.compression.alg, 'zstd');

  // 3. POST /ontology/v2/query/<packCid> across all 4 ops
  const ptRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'pointLookup', eid: 250 }),
    }),
    ENV,
    deps,
  );
  assert.equal(ptRes.status, 200, await ptRes.clone().text());
  const ptJson = await ptRes.json();
  assert.equal(ptJson.result.found, true);
  assert.equal(ptJson.result.entity.name, 'zstd.00250');
  assert.equal(ptJson.result.entity.byteSize, 25_000);

  const rangeRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'rangeScan', lo: 10_000, hi: 11_000, preferColumnZoneMap: true }),
    }),
    ENV,
    deps,
  );
  assert.equal(rangeRes.status, 200);
  assert.equal((await rangeRes.json()).result.count, 10);

  const projRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'projectColumns' }),
    }),
    ENV,
    deps,
  );
  assert.equal(projRes.status, 200);
  const projJson = await projRes.json();
  assert.equal(projJson.result.totalRows, 400);
  assert.equal(projJson.result.rows[399].name, 'zstd.00400');

  const travRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/query/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'traverse2Hop', startEid: 10, relKind: ':kotoba/requires' }),
    }),
    ENV,
    deps,
  );
  assert.equal(travRes.status, 200);
  assert.deepEqual((await travRes.json()).result.reached, [11, 12, 13, 14]);

  // 4. POST /ontology/v2/sql/<packCid> over Zstd-compressed columns + Paged CSR JOIN
  const sqlRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: `SELECT e.name AS src_name, r.dst_eid
              FROM CompatModule e
              INNER JOIN requires r ON e.eid = r.src_eid
              WHERE e.eid = 1
              ORDER BY r.dst_eid ASC`,
        eidRange: { lo: 1, hi: 20 },
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(sqlRes.status, 200, await sqlRes.clone().text());
  const sqlJson = await sqlRes.json();
  assert.equal(sqlJson.rowCount, 2);
  assert.equal(sqlJson.rows[0].src_name, 'zstd.00001');
  assert.equal(sqlJson.rows[0].dst_eid, 2);
  assert.equal(sqlJson.rows[1].dst_eid, 3);

  // 5. Fail-closed zip-bomb enforcement: declared uncompressed_bytes > SNAPSHOT_V2_MAX_DECOMPRESSED_BYTES
  // refused on PUT (400) AND on read (502) BEFORE decompressing!
  const tightEnv = { ...ENV, SNAPSHOT_V2_MAX_DECOMPRESSED_BYTES: '1024' };
  const sFresh = fakeStore();
  const putTooLarge = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    tightEnv,
    { fetchImpl: sFresh.fetchImpl, now: NOW },
  );
  assert.equal(putTooLarge.status, 400);
  assert.equal((await putTooLarge.json()).error, ':snapshot-v2/decompressed-size-exceeded');
  assert.equal(dataKeys(sFresh).length, 0);

  // Forged zip-bomb envelope declaring 64 MiB uncompressed_bytes rejected fail-closed before decode
  const fakePlain = encodeRawBlock(encodeUtf8('bomb'));
  const bombBlock = encodeDagCborBlock({
    schema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
    alg: 'zstd',
    uncompressed_bytes: 64n * 1024n * 1024n,
    plaintext_cid: new CidLink(fakePlain.cid),
    payload: zstd.compress(encodeUtf8('bomb')),
  });
  const bombCar = packCarV2([bombBlock.cid], [{ cid: bombBlock.cid, bytes: bombBlock.raw }], { includeIndex: true });
  const bombPackCid = rawCid(bombCar.archiveBytes);
  const bombPut = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${bombPackCid}`, {
      method: 'PUT',
      body: bombCar.archiveBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    { fetchImpl: sFresh.fetchImpl, now: NOW },
  );
  assert.equal(bombPut.status, 400);
  assert.equal((await bombPut.json()).error, ':snapshot-v2/decompressed-size-exceeded');
});

// ── 8. Auto SQL Column Projection & Zone-Map / EID Pushdown ──────────────────

test('POST /ontology/v2/sql/<packCid>: auto column projection, eid/byteSize zone-map pushdown, SELECT * fallback, and soundness', async () => {
  const { entities, edges } = buildDataset(384, 'auto');
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: {
      includeColumnDag: true,
      includePagedCsr: true,
      prollyPageSize: 64,
      columnPageSize: 64, // 6 row groups * 64 entities = 384
      csrPageSize: 128,
    },
  });
  const archive = written.carv2.archiveBytes;
  const packCid = rawCid(archive);

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    deps,
  );
  assert.equal(putRes.status, 201);

  // 1. Auto column projection: GROUP BY class fetches ONLY eid & class (12 cols vs 84 cols) and 0 CSR pages!
  const groupRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT class, COUNT(*) AS cnt FROM entities GROUP BY class ORDER BY class ASC',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(groupRes.status, 200, await groupRes.clone().text());
  const groupJson = await groupRes.json();
  assert.deepEqual(groupJson.autoPushdown.inferredColumns, ['eid', 'class']);
  assert.deepEqual(groupJson.autoPushdown.appliedColumns, ['eid', 'class']);
  assert.equal(groupJson.autoPushdown.inferredIncludeCsrLinkTables, false);
  assert.equal(groupJson.autoPushdown.fallbackReason, null);
  assert.equal(groupJson.sqlStats.csrPagesFetched, 0);
  assert.equal(groupJson.sqlStats.columnsFetched, 12); // 6 row groups * 2 columns

  // Compare against SELECT * safe fallback (all 14 standard columns = 6 * 14 = 84 cols fetched)
  const starRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT * FROM entities ORDER BY eid ASC', limit: 5 }),
    }),
    ENV,
    deps,
  );
  assert.equal(starRes.status, 200);
  const starJson = await starRes.json();
  assert.equal(starJson.autoPushdown.fallbackReason, 'select-star');
  assert.equal(starJson.autoPushdown.appliedColumns.length, 14);
  assert.equal(starJson.sqlStats.columnsFetched, 84);
  assert.ok(groupJson.sqlStats.columnsFetched < starJson.sqlStats.columnsFetched * 0.2);

  // 2. Auto byte_size range pushdown via @param (half-open bounds + int64ToJson serialization + group pruning)
  const byteRangeRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT eid, name FROM entities WHERE byte_size >= @lo AND byte_size < @hi ORDER BY eid ASC',
        params: { lo: 30_000, hi: 31_000 },
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(byteRangeRes.status, 200);
  const byteRangeJson = await byteRangeRes.json();
  assert.equal(byteRangeJson.rowCount, 10); // eids 300..309
  assert.deepEqual(byteRangeJson.autoPushdown.inferredByteSizeRange, { lo: 30_000, hi: 31_000 });
  assert.deepEqual(byteRangeJson.autoPushdown.appliedByteSizeRange, { lo: 30_000, hi: 31_000 });
  assert.deepEqual(byteRangeJson.autoPushdown.appliedColumns, ['eid', 'class', 'name', 'byte_size']);
  assert.ok(byteRangeJson.sqlStats.groupsPruned >= 4, `expected >= 4 groups pruned, got ${byteRangeJson.sqlStats.groupsPruned}`);

  // 3. Auto eidRange pushdown with BETWEEN, single-element IN, and caller intersection (never widens!)
  const betweenRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT name FROM entities WHERE eid BETWEEN 140 AND 200 ORDER BY eid ASC',
        eidRange: { lo: 130, hi: 145 },
        columns: ['eid', 'name'],
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(betweenRes.status, 200);
  const betweenJson = await betweenRes.json();
  assert.equal(betweenJson.rowCount, 5); // intersection [140, 145) -> eids 140..144
  assert.deepEqual(betweenJson.autoPushdown.inferredEidRange, { lo: 140, hi: 201 });
  assert.deepEqual(betweenJson.autoPushdown.appliedEidRange, { lo: 140, hi: 145 });
  assert.deepEqual(betweenJson.autoPushdown.appliedColumns, ['eid', 'class', 'name']);
  assert.ok(betweenJson.sqlStats.groupsPruned >= 4);

  // Single-element IN + unbounded upper int64 (>=) serializes hi via int64ToJson
  const singleInRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT eid, name FROM entities WHERE eid IN (350) AND byte_size >= 35000',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(singleInRes.status, 200);
  const singleInJson = await singleInRes.json();
  assert.equal(singleInJson.rowCount, 1);
  assert.equal(singleInJson.rows[0].eid, 350);
  assert.deepEqual(singleInJson.autoPushdown.inferredEidRange, { lo: 350, hi: 351 });
  assert.equal(singleInJson.autoPushdown.inferredByteSizeRange.lo, 35000);
  assert.equal(singleInJson.autoPushdown.inferredByteSizeRange.hi, '9223372036854775808');

  // Caller explicit `columns` MUST NOT be widened even on `SELECT *`
  const callerRestrictedRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT * FROM entities WHERE eid = 1',
        columns: ['eid', 'name'],
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(callerRestrictedRes.status, 200);
  const callerRestrictedJson = await callerRestrictedRes.json();
  assert.equal(callerRestrictedJson.autoPushdown.fallbackReason, 'select-star');
  assert.deepEqual(callerRestrictedJson.autoPushdown.appliedColumns, ['eid', 'class', 'name']);
  assert.deepEqual(callerRestrictedJson.columns, ['eid', 'class', 'name']);

  // 4. Soundness: OR, NOT, and entity self-join do NOT falsely narrow ranges
  const orRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT eid FROM entities WHERE eid = 1 OR eid = 384 ORDER BY eid ASC',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(orRes.status, 200);
  const orJson = await orRes.json();
  assert.equal(orJson.rowCount, 2);
  assert.equal(orJson.autoPushdown.inferredEidRange, null);

  const notRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT COUNT(*) AS cnt FROM entities WHERE NOT (eid < 380)',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(notRes.status, 200);
  const notJson = await notRes.json();
  assert.equal(notJson.rows[0].cnt, 5); // 380..384
  assert.equal(notJson.autoPushdown.inferredEidRange, null);

  // Invalid SQL / write statement fails safely via canonical SqlError (HTTP 400)
  const writeSql = await handle(
    new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'DROP TABLE entities' }),
    }),
    ENV,
    deps,
  );
  assert.equal(writeSql.status, 400);
  assert.equal((await writeSql.json()).error, 'sql-write-refused');
});

// ── 9. Multi-Shard Federated SQL (POST /ontology/v2/sql) ─────────────────────

test('POST /ontology/v2/sql: cross-shard SELECT/GROUP BY/JOIN, shardHints pruning, READ_DENY_CIDS 451, >16 shards 400, encrypted shard 400', async () => {
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('multi-shard-src')).cid, ':cid/source-form');
  const makeShard = (startEid: number, endEid: number, classes: Array<':kotoba/CompatModule' | ':kotoba/NativeModule'>, extraEdges: EdgeRecord[] = []) => {
    const entities: EntityRecord[] = [];
    const edges: EdgeRecord[] = [...extraEdges];
    for (let i = startEid; i <= endEid; i++) {
      const eid = BigInt(i);
      const cls = classes[i % classes.length];
      entities.push({
        eid,
        entityClass: cls,
        name: `shard.${String(i).padStart(4, '0')}`,
        domain: `dom-${i % 3}`,
        relPath: `shards/${i}.kotoba`,
        byteSize: BigInt(i * 100),
        lineCount: 10n,
        symbolCount: 2n,
        exportCount: 1n,
        commentRatio: ExactF64.fromNumber(0.5),
        isPureForm: i % 2 === 0,
        hasExports: true,
        sourceCid: srcCid,
        txEpoch: 1n,
      });
      if (i < endEid) {
        edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
      }
    }
    return writeSnapshotV2({
      oacSchemaCid: SCHEMA_CID,
      entities,
      edges,
      profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 64, csrPageSize: 128 },
    });
  };

  // Shard 1: eids 1..128 (with cross-shard edge 128 -> 129!), CompatModule only
  const shard1 = makeShard(1, 128, [':kotoba/CompatModule'], [
    { srcEid: 128n, relKind: ':kotoba/requires', dstEid: 129n },
  ]);
  // Shard 2: eids 129..256, CompatModule & NativeModule
  const shard2 = makeShard(129, 256, [':kotoba/CompatModule', ':kotoba/NativeModule']);
  // Shard 3: eids 257..384, NativeModule only
  const shard3 = makeShard(257, 384, [':kotoba/NativeModule']);

  const cid1 = rawCid(shard1.carv2.archiveBytes);
  const cid2 = rawCid(shard2.carv2.archiveBytes);
  const cid3 = rawCid(shard3.carv2.archiveBytes);

  const s = fakeStore();
  const edgeCache = new MemoryEdgeSegmentCache();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache };

  for (const [cid, bytes] of [
    [cid1, shard1.carv2.archiveBytes],
    [cid2, shard2.carv2.archiveBytes],
    [cid3, shard3.carv2.archiveBytes],
  ] as const) {
    const put = await handle(
      new Request(`https://yataverse.com/ontology/v2/packs/${cid}`, {
        method: 'PUT',
        body: bytes,
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
      }),
      ENV,
      deps,
    );
    assert.equal(put.status, 201);
  }

  // 1. Cross-shard GROUP BY across all 3 shards
  const aggRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [cid1, cid2, cid3],
        sql: 'SELECT class, COUNT(*) AS cnt FROM entities GROUP BY class ORDER BY class ASC',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(aggRes.status, 200, await aggRes.clone().text());
  assert.equal(aggRes.headers.get('cache-control'), 'no-store');
  const aggJson = await aggRes.json();
  assert.equal(aggJson.shardsTotal, 3);
  assert.equal(aggJson.shardsPruned, 0);
  assert.equal(aggJson.shardsScanned, 3);
  assert.deepEqual(aggJson.rows, [
    { class: ':kotoba/CompatModule', cnt: 192 }, // 128 + 64
    { class: ':kotoba/NativeModule', cnt: 192 }, // 64 + 128
  ]);
  assert.deepEqual(aggJson.autoPushdown.appliedColumns, ['eid', 'class']);

  // 2. Cross-shard JOIN across boundary edge 128 (shard 1) -> 129 (shard 2)
  const crossJoinRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [cid1, cid2, cid3],
        sql: `SELECT a.name AS src_name, b.name AS dst_name
              FROM entities a
              INNER JOIN requires r ON a.eid = r.src_eid
              INNER JOIN entities b ON r.dst_eid = b.eid
              WHERE a.eid = 128`,
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(crossJoinRes.status, 200, await crossJoinRes.clone().text());
  const crossJoinJson = await crossJoinRes.json();
  assert.deepEqual(crossJoinJson.rows, [{ src_name: 'shard.0128', dst_name: 'shard.0129' }]);
  assert.equal(crossJoinJson.autoPushdown.inferredIncludeCsrLinkTables, true);

  // 3. shardHints pruning skips shard 1 & shard 3 with ZERO B2 reads on pruned shards!
  const shardHints = [
    { packCid: cid1, minEid: 1, maxEid: 128, minByteSize: 100, maxByteSize: 12800, entityClasses: [':kotoba/CompatModule'] },
    { packCid: cid2, minEid: 129, maxEid: 256, minByteSize: 12900, maxByteSize: 25600, entityClasses: [':kotoba/CompatModule', ':kotoba/NativeModule'] },
    { packCid: cid3, minEid: 257, maxEid: 384, minByteSize: 25700, maxByteSize: 38400, entityClasses: [':kotoba/NativeModule'] },
  ];
  edgeCache.clear();
  const logBeforePruned = s.log.length;
  const prunedRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [cid1, cid2, cid3],
        shardHints,
        sql: 'SELECT eid, name FROM entities WHERE eid BETWEEN 150 AND 152 ORDER BY eid ASC',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(prunedRes.status, 200);
  const prunedJson = await prunedRes.json();
  assert.equal(prunedJson.shardsTotal, 3);
  assert.equal(prunedJson.shardsPruned, 2);
  assert.equal(prunedJson.shardsScanned, 1);
  assert.deepEqual(prunedJson.rows, [
    { eid: 150, name: 'shard.0150' },
    { eid: 151, name: 'shard.0151' },
    { eid: 152, name: 'shard.0152' },
  ]);
  const prunedLogs = s.log.slice(logBeforePruned);
  assert.ok(prunedLogs.some((r) => r.path.endsWith(cid2)));
  assert.equal(prunedLogs.some((r) => r.path.endsWith(cid1) || r.path.endsWith(cid3)), false);

  // Entity class hint pruning: querying CompatModule prunes shard 3 (NativeModule-only)
  const classPruneRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [cid1, cid2, cid3],
        shardHints,
        sql: 'SELECT COUNT(*) AS cnt FROM CompatModule',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(classPruneRes.status, 200);
  const classPruneJson = await classPruneRes.json();
  assert.equal(classPruneJson.shardsPruned, 1);
  assert.equal(classPruneJson.shardsScanned, 2);
  assert.equal(classPruneJson.rows[0].cnt, 192);

  // All shards pruned -> 200 with 0 rows and 0 B2 reads
  const logBeforeAllPruned = s.log.length;
  const allPrunedRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [cid1, cid2, cid3],
        shardHints,
        sql: 'SELECT eid FROM CompatModule WHERE eid = 999999',
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(allPrunedRes.status, 200);
  const allPrunedJson = await allPrunedRes.json();
  assert.equal(allPrunedJson.shardsPruned, 3);
  assert.equal(allPrunedJson.shardsScanned, 0);
  assert.equal(allPrunedJson.rowCount, 0);
  assert.equal(s.log.length, logBeforeAllPruned);

  // 4. READ_DENY_CIDS -> 451 BEFORE EdgeSegmentCache or B2 read!
  const logBeforeDeny = s.log.length;
  let spyMatches = 0;
  const denyRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [cid1, cid2],
        sql: 'SELECT COUNT(*) FROM entities',
      }),
    }),
    { ...ENV, READ_DENY_CIDS: cid2 },
    {
      ...deps,
      edgeCache: {
        async match() { spyMatches += 1; return undefined; },
        async put() {},
      },
    },
  );
  assert.equal(denyRes.status, 451);
  assert.equal(spyMatches, 0);
  assert.equal(s.log.length, logBeforeDeny);

  // 5. Validation failures: empty packCids -> 400, >16 shards -> 400, encrypted shard -> 400, GET -> 405
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v2/sql', { method: 'GET' }),
      ENV,
      deps,
    )).status,
    405,
  );
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v2/sql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ packCids: [], sql: 'SELECT COUNT(*) FROM entities' }),
      }),
      ENV,
      deps,
    )).status,
    400,
  );
  const seventeenCids = Array.from({ length: 17 }, (_, idx) => rawCid(Buffer.from(`shard-${idx}`)));
  const tooMany = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ packCids: seventeenCids, sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    ENV,
    deps,
  );
  assert.equal(tooMany.status, 400);
  assert.equal((await tooMany.json()).error, 'too-many-shards');

  // Encrypted shard placed in public store -> 400 encrypted-pack-requires-private-route
  const privKey = makeKey32(91);
  const sealedShard = await sealPrivateSnapshotV2({
    keyBytes32: privKey,
    snapshotEpoch: 1n,
    oacSchemaCid: SCHEMA_CID,
    entities: buildDataset(8, 'enc').entities,
    edges: [],
  });
  const encCid = rawCid(sealedShard.carv2.archiveBytes);
  s.objects.set(`ipld/snapshot-v2-packs/${encCid}`, Buffer.from(sealedShard.carv2.archiveBytes));
  const encRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ packCids: [cid1, encCid], sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    ENV,
    deps,
  );
  assert.equal(encRes.status, 400);
  assert.equal((await encRes.json()).error, 'encrypted-pack-requires-private-route');
});

// ── 10. Authenticated Private SQL (POST /ontology/v2/private-sql/<packCid>) ─

test('POST /ontology/v2/private-sql/<packCid>: auth fail-closed, lazy column decrypt + JOIN, opaque byteSizeRange 400, READ_DENY_CIDS 451/503', async () => {
  const key = makeKey32(55);
  const wrongKey = makeKey32(56);
  const { entities, edges } = buildDataset(256, 'privsql');
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 9n,
    oacSchemaCid: SCHEMA_CID,
    entities,
    edges,
    profile: {
      includeColumnDag: true,
      includePagedCsr: true,
      prollyPageSize: 32,
      columnPageSize: 64,
      csrPageSize: 128,
    },
  });
  const archive = sealed.carv2.archiveBytes;
  const packCid = rawCid(archive);
  const readerToken = 'yv_priv_sql_reader_0123456789';
  const badToken = 'yv_priv_sql_bad_9876543210';

  const privEnv = {
    ...ENV,
    FOUNDRY_PRIVATE_SNAPSHOT_V2: JSON.stringify({
      [packCid]: [{ subject: 'user-bob', clientId: 'awai-app', tokenSha256: sha(readerToken) }],
    }),
    FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({
      [packCid]: Buffer.from(key).toString('base64url'),
    }),
  };

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-packs/${packCid}`, {
      method: 'PUT',
      body: archive,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    privEnv,
    deps,
  );
  assert.equal(putRes.status, 201);

  // 1. Missing bearer -> 401; bad bearer -> 403; GET -> 405
  assert.equal(
    (await handle(
      new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
      }),
      privEnv,
      deps,
    )).status,
    401,
  );
  assert.equal(
    (await handle(
      new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${badToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
      }),
      privEnv,
      deps,
    )).status,
    403,
  );
  assert.equal(
    (await handle(
      new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, { method: 'GET' }),
      privEnv,
      deps,
    )).status,
    405,
  );

  // 2. Valid grant + autoPushdown column projection (GROUP BY class decrypts minimal columns only)
  const privSqlRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT class, COUNT(*) AS cnt FROM entities GROUP BY class ORDER BY class ASC',
      }),
    }),
    privEnv,
    deps,
  );
  assert.equal(privSqlRes.status, 200, await privSqlRes.clone().text());
  assert.equal(privSqlRes.headers.get('cache-control'), 'no-store');
  const privSqlJson = await privSqlRes.json();
  assert.equal(privSqlJson.ok, true);
  assert.equal(privSqlJson.manifestCid, sealed.manifestCid);
  assert.deepEqual(privSqlJson.autoPushdown.appliedColumns, ['eid', 'class']);
  assert.equal(privSqlJson.sqlStats.csrPagesFetched, 0);
  assert.equal(privSqlJson.sqlStats.columnsFetched, 8);
  assert.ok(privSqlJson.privateStats.pagesDecrypted < privSqlJson.privateStats.totalEncryptedPages * 0.25);

  // 3. WHERE byte_size >= ... works cleanly while NEVER inferring/pushing byteSizeRange onto :opaque-unordered!
  const filterByteRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT eid, name FROM entities WHERE byte_size >= 25300 ORDER BY eid ASC',
      }),
    }),
    privEnv,
    deps,
  );
  assert.equal(filterByteRes.status, 200);
  const filterByteJson = await filterByteRes.json();
  assert.equal(filterByteJson.rowCount, 4); // 253..256
  assert.equal(filterByteJson.autoPushdown.inferredByteSizeRange, null);
  assert.equal(filterByteJson.autoPushdown.appliedByteSizeRange, null);
  assert.deepEqual(filterByteJson.autoPushdown.appliedColumns, ['eid', 'class', 'name', 'byte_size']);

  // 4. JOIN over encrypted Paged CSR `requires`
  const privJoinRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: `SELECT e.name AS src_name, r.dst_eid
              FROM CompatModule e
              INNER JOIN requires r ON e.eid = r.src_eid
              WHERE e.eid = 1
              ORDER BY r.dst_eid ASC`,
      }),
    }),
    privEnv,
    deps,
  );
  assert.equal(privJoinRes.status, 200);
  const privJoinJson = await privJoinRes.json();
  assert.equal(privJoinJson.rowCount, 2);
  assert.equal(privJoinJson.rows[0].src_name, 'privsql.00001');
  assert.equal(privJoinJson.rows[0].dst_eid, 2);
  assert.equal(privJoinJson.rows[1].dst_eid, 3);
  assert.equal(privJoinJson.autoPushdown.inferredIncludeCsrLinkTables, true);

  // 5. Explicit byteSizeRange on :opaque-unordered -> HTTP 400 BEFORE decrypting any page!
  const logBeforeRefused = s.log.length;
  const explicitRangeRefused = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        sql: 'SELECT eid FROM entities',
        byteSizeRange: { lo: 100, hi: 500 },
      }),
    }),
    { ...privEnv, SNAPSHOT_V2_PREFETCH_BYTES: '0' },
    deps,
  );
  assert.equal(explicitRangeRefused.status, 400);
  assert.equal((await explicitRangeRefused.json()).error, ':kotobase.storage/opaque-unordered-range-refused');
  // Only HEAD + CARv2 header/index + manifest + privateDirectory were fetched (no cipher blocks decrypted)
  const refusedReads = s.log.slice(logBeforeRefused);
  assert.ok(refusedReads.length <= 8, `expected minimal metadata-only reads on refused range, got ${refusedReads.length}`);

  // 6. READ_DENY_CIDS on packCid -> 451 BEFORE auth & B2; malformed READ_DENY_CIDS -> 503 BEFORE auth & B2!
  const logBeforeDeny = s.log.length;
  const denyPackRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    { ...privEnv, READ_DENY_CIDS: packCid },
    deps,
  );
  assert.equal(denyPackRes.status, 451);
  assert.equal(s.log.length, logBeforeDeny, 'READ_DENY_CIDS must block private-sql before auth and B2');

  const badDenyRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    { ...privEnv, READ_DENY_CIDS: 'bad-cid' },
    deps,
  );
  assert.equal(badDenyRes.status, 503);
  assert.equal(s.log.length, logBeforeDeny);

  // Denied manifestCid -> 451 even with valid auth
  const denyManifestRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    { ...privEnv, READ_DENY_CIDS: sealed.manifestCid },
    deps,
  );
  assert.equal(denyManifestRes.status, 451);

  // 7. Wrong key -> 502 :snapshot-v2/aead-auth-failed
  const wrongKeyRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    {
      ...privEnv,
      FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS: JSON.stringify({
        [packCid]: Buffer.from(wrongKey).toString('base64url'),
      }),
    },
    deps,
  );
  assert.equal(wrongKeyRes.status, 502);
  assert.equal((await wrongKeyRes.json()).error, ':snapshot-v2/aead-auth-failed');

  // 8. Tampered column-dag ciphertext block -> 502 :block/cid-mismatch
  const colDirEntry = sealed.directory.find((d) => d.viewKind === 'column-dag')!;
  const targetEntry = sealed.carv2.entries.find((e) => e.cid === colDirEntry.cipherCid)!;
  const b2Key = `ipld/snapshot-v2-private-packs/${packCid}`;
  const tamperedBuf = Buffer.from(s.objects.get(b2Key)!);
  tamperedBuf[targetEntry.blockOffset + 10] ^= 0x01;
  s.objects.set(b2Key, tamperedBuf);
  const tamperedRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/private-sql/${packCid}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM entities' }),
    }),
    privEnv,
    deps,
  );
  assert.equal(tamperedRes.status, 502);
  assert.equal((await tamperedRes.json()).error, ':block/cid-mismatch');
});
