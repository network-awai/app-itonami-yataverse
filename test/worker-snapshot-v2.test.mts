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
