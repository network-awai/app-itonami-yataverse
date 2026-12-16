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

// ── 11. Step 2: Worker SQL Row Group Pruning Metadata + Legacy Fallback ──────

test('Step 2: POST /ontology/v2/sql/<packCid> prunes Row Groups via class/domain/trigram/externalId metadata and fails safe on legacy shards', async () => {
  const mod = await import('../src/snapshot-v2/index.mts');
  const src = new mod.CidLink(mod.encodeRawBlock(mod.encodeUtf8('worker-step2-src')).cid, ':cid/source-form');

  const mk = (
    eid: number,
    entityClass: string,
    name: string,
    domain: string,
    relPath: string,
  ) => ({
    eid: BigInt(eid),
    entityClass,
    name,
    domain,
    relPath,
    byteSize: BigInt(1000 + eid * 10),
    lineCount: 10n,
    symbolCount: 2n,
    exportCount: 1n,
    commentRatio: mod.ExactF64.fromNumber(0.25),
    isPureForm: true,
    hasExports: true,
    sourceCid: src,
    txEpoch: 1n,
  });

  // 24 entities across 6 Row Groups (columnPageSize: 4) with distinct classes/domains/names/IDs
  const entities = [
    mk(1, ':hojin/HojinTookiJittai', 'Toyota Motor Corp', 'JP', 'tooki/hojin:jcn:1180301018771'),
    mk(2, ':hojin/HojinTookiJittai', 'Sony Group Corp', 'JP', 'tooki/hojin:jcn:7010401045660'),
    mk(3, ':hojin/HojinTookiJittai', 'Nintendo Co', 'JP', 'tooki/hojin:jcn:9130001018995'),
    mk(4, ':hojin/HojinTookiJittai', 'Hitachi Ltd', 'JP', 'tooki/hojin:jcn:7010001008844'),

    mk(5, ':sekai-hojin/SekaiHojinKihon', 'NVIDIA Corporation', 'gleif:US', 'gleif/lei2/21380076YXF6KFRJMP45'),
    mk(6, ':sekai-hojin/SekaiHojinKihon', 'Alphabet Inc', 'gleif:US', 'gleif/lei2/5493006MHB84DD0ZWV18'),
    mk(7, ':sekai-hojin/SekaiHojinKihon', 'Amazon.com Inc', 'gleif:US', 'gleif/lei2/ZXTILKJKG63JELOEG630'),
    mk(8, ':sekai-hojin/SekaiHojinKihon', 'Meta Platforms', 'gleif:US', 'gleif/lei2/BQ4H4711021240000112'),

    mk(9, ':oac/SekaiJittaiKigyo', 'AAPL', 'sekai-sec-edgar-issuers', 'wave67/sekai-sec-edgar-issuers/AAPL'),
    mk(10, ':oac/SekaiJittaiKigyo', 'MSFT', 'sekai-sec-edgar-issuers', 'wave67/sekai-sec-edgar-issuers/MSFT'),
    mk(11, ':oac/SekaiJittaiKigyo', 'GOOGL', 'sekai-sec-edgar-issuers', 'wave67/sekai-sec-edgar-issuers/GOOGL'),
    mk(12, ':oac/SekaiJittaiKigyo', 'NVDA', 'sekai-sec-edgar-issuers', 'wave67/sekai-sec-edgar-issuers/NVDA'),

    mk(13, ':sekai-seisai/SekaiSeisaiShitei', 'Sanction Target 1', 'sanctions:ofac', 'sanctions/ofac/SDN-1001'),
    mk(14, ':sekai-seisai/SekaiSeisaiShitei', 'Sanction Target 2', 'sanctions:ofac', 'sanctions/ofac/SDN-1002'),
    mk(15, ':sekai-seisai/SekaiSeisaiShitei', 'Sanction Target 3', 'sanctions:eu', 'sanctions/eu/EU-2001'),
    mk(16, ':sekai-seisai/SekaiSeisaiShitei', 'Sanction Target 4', 'sanctions:eu', 'sanctions/eu/EU-2002'),

    mk(17, ':hojin/HojinKanpoKokoku', 'Kanpo Merger A', 'JP-kanpo', 'tooki/hojin:jcn:3010001000001'),
    mk(18, ':hojin/HojinKanpoKokoku', 'Kanpo Merger B', 'JP-kanpo', 'tooki/hojin:jcn:3010001000002'),
    mk(19, ':hojin/HojinKanpoKokoku', 'Kanpo Merger C', 'JP-kanpo', 'tooki/hojin:jcn:3010001000003'),
    mk(20, ':hojin/HojinKanpoKokoku', 'Kanpo Merger D', 'JP-kanpo', 'tooki/hojin:jcn:3010001000004'),

    mk(21, ':chotatsu/KokkaChotatsuAnken', 'Defense IT Procurement', 'bunrui-cofog:02.1', 'soshiki/JP/MOD-21'),
    mk(22, ':chotatsu/KokkaChotatsuAnken', 'Health System Lot', 'bunrui-cofog:07.3', 'soshiki/JP/MHLW-22'),
    mk(23, ':chotatsu/KokkaChotatsuAnken', 'Transport Grid Upgrade', 'bunrui-cofog:04.5', 'soshiki/JP/MLIT-23'),
    mk(24, ':chotatsu/KokkaChotatsuAnken', 'Education Portal', 'bunrui-cofog:09.1', 'soshiki/JP/MEXT-24'),
  ];

  const profile = {
    useCarV2: true,
    includeProllySelective: true,
    prollyPageSize: 8,
    includeColumnDag: true,
    columnPageSize: 4,
    includePagedCsr: false,
    csrPageSize: 16,
    rootMode: 'single-root' as const,
  };

  const prunedPack = mod.writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile,
    includeRowGroupPruningMetadata: true,
    entities,
    edges: [],
  });
  const legacyPack = mod.writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile,
    entities,
    edges: [],
  });

  const prunedCid = rawCid(prunedPack.carv2.archiveBytes);
  const legacyCid = rawCid(legacyPack.carv2.archiveBytes);

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  for (const [cid, bytes] of [
    [prunedCid, prunedPack.carv2.archiveBytes],
    [legacyCid, legacyPack.carv2.archiveBytes],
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

  const runSql = async (packCid: string, sql: string) => {
    const res = await handle(
      new Request(`https://yataverse.com/ontology/v2/sql/${packCid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql }),
      }),
      ENV,
      deps,
    );
    assert.equal(res.status, 200, `SQL failed for ${sql}`);
    return res.json();
  };

  const fullScan = await runSql(prunedCid, 'SELECT eid, name FROM entities ORDER BY eid ASC');
  assert.equal(fullScan.sqlStats.groupsTotal, 6);
  assert.equal(fullScan.sqlStats.groupsPruned, 0);

  // Pruned queries vs legacy 14-column baseline parity
  const prunedQueries: Array<{ sql: string; expectedNames: string[] }> = [
    { sql: "SELECT name FROM entities WHERE name ILIKE '%aapl%'", expectedNames: ['AAPL'] },
    { sql: "SELECT name FROM entities WHERE LOWER(name) LIKE '%toyota%'", expectedNames: ['Toyota Motor Corp'] },
    {
      sql: "SELECT name FROM entities WHERE class = ':hojin/HojinTookiJittai' ORDER BY eid ASC",
      expectedNames: ['Toyota Motor Corp', 'Sony Group Corp', 'Nintendo Co', 'Hitachi Ltd'],
    },
    {
      sql: "SELECT name FROM entities WHERE domain = 'gleif:US' ORDER BY eid ASC",
      expectedNames: ['NVIDIA Corporation', 'Alphabet Inc', 'Amazon.com Inc', 'Meta Platforms'],
    },
    {
      sql: "SELECT name, external_id FROM entities WHERE external_id = '21380076YXF6KFRJMP45'",
      expectedNames: ['NVIDIA Corporation'],
    },
  ];

  for (const tc of prunedQueries) {
    const prunedRes = await runSql(prunedCid, tc.sql);
    const legacyRes = await runSql(legacyCid, tc.sql);
    assert.equal(prunedRes.sqlStats.groupsTotal, 6);
    assert.ok(prunedRes.sqlStats.groupsPruned >= 4, `expected >= 4/6 groups pruned for ${tc.sql}, got ${prunedRes.sqlStats.groupsPruned}`);
    assert.ok(prunedRes.sqlStats.carBytesRead < fullScan.sqlStats.carBytesRead);
    assert.ok(prunedRes.sqlStats.columnsFetched < fullScan.sqlStats.columnsFetched);
    assert.equal(legacyRes.sqlStats.groupsPruned, 0, 'legacy 14-col shard must still read safely without pruning');
    assert.deepEqual(
      prunedRes.rows.map((r: { name: string }) => r.name),
      tc.expectedNames,
    );
    assert.deepEqual(prunedRes.rows, legacyRes.rows);
  }

  // Fail-safe queries (<3 chars, NOT ILIKE, OR across unindexed columns) must NEVER falsely prune
  for (const safeSql of [
    "SELECT name FROM entities WHERE name LIKE '%a%' ORDER BY eid ASC",
    "SELECT name FROM entities WHERE name NOT ILIKE '%aapl%' ORDER BY eid ASC",
    "SELECT name FROM entities WHERE name ILIKE '%aapl%' OR byte_size > 1000 ORDER BY eid ASC",
  ]) {
    const prunedRes = await runSql(prunedCid, safeSql);
    const legacyRes = await runSql(legacyCid, safeSql);
    assert.equal(prunedRes.sqlStats.groupsPruned, 0, `fail-safe violated for ${safeSql}`);
    assert.deepEqual(prunedRes.rows, legacyRes.rows);
  }
});

// ── 12. Step 3: v1 Snake-Case Aliases, 6 Domain Columns, Multi-Shard Hints, and /shard-summary ─

test('Step 3: snake_case aliases, native+virtual 6 domain columns, multi-shard shardHints, and GET|HEAD /ontology/v2/shard-summary', async () => {
  const mod = await import('../src/snapshot-v2/index.mts');
  const src = new mod.CidLink(mod.encodeRawBlock(mod.encodeUtf8('worker-step3-src')).cid, ':cid/source-form');

  const mk = (
    eid: number,
    entityClass: string,
    name: string,
    domain: string,
    relPath: string,
    extra: Record<string, unknown> = {},
  ) => ({
    eid: BigInt(eid),
    entityClass,
    name,
    domain,
    relPath,
    byteSize: BigInt(500 + eid * 10),
    lineCount: 8n,
    symbolCount: 1n,
    exportCount: 1n,
    commentRatio: mod.ExactF64.fromNumber(0.1),
    isPureForm: true,
    hasExports: false,
    sourceCid: src,
    txEpoch: 1n,
    ...extra,
  });

  const baseEntities = [
    mk(1, ':hojin/HojinTookiJittai', 'Hojin Entity', 'JP', 'tooki/hojin:jcn:1000012160153'),
    mk(2, ':sekai-seisai/SekaiSeisaiShitei', 'Sanction Entity', 'sanctions:ofac', 'sanctions/ofac/SDN-777'),
    mk(3, ':sekai-hojin/SekaiHojinKihon', 'LEI Entity', 'gleif:US', 'gleif/lei2/21380076YXF6KFRJMP45'),
    mk(4, ':hojin/HojinKanpoKokoku', 'Kanpo Entity', 'JP', 'tooki/hojin:jcn:2000012160999'),
    mk(5, ':chotatsu/KokkaChotatsuAnken', 'Chotatsu Entity', 'bunrui-cofog:01.1', 'soshiki/JP/GOV-55'),
  ];

  const profile = {
    useCarV2: true,
    includeProllySelective: true,
    prollyPageSize: 16,
    includeColumnDag: true,
    columnPageSize: 2,
    includePagedCsr: false,
    csrPageSize: 16,
    rootMode: 'single-root' as const,
  };

  // Legacy 14-column shard + Native 20-column shard + Secondary GLEIF-only shard + >200-domain shard
  const legacyPack = mod.writeSnapshotV2({ oacSchemaCid: SCHEMA_CID, profile, entities: baseEntities, edges: [] });
  const nativeEntities = baseEntities.map((e, i) =>
    i === 4 ? { ...e, parentKey: 'jp:cabinet:gov', numericValue: 123456n } : e,
  );
  const nativePack = mod.writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile,
    includeRowGroupPruningMetadata: true,
    includeDomainColumns: true,
    entities: nativeEntities,
    edges: [],
  });
  const gleifOnlyPack = mod.writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile,
    includeRowGroupPruningMetadata: true,
    entities: [mk(101, ':sekai-hojin/SekaiHojinKihon', 'Extra LEI', 'gleif:DE', 'gleif/lei2/529900T8BM49AURSDO55')],
    edges: [],
  });
  const manyDomainPack = mod.writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: { ...profile, columnPageSize: 250 },
    entities: Array.from({ length: 210 }, (_, idx) =>
      mk(idx + 1, ':hojin/HojinTookiJittai', `DomCo ${idx}`, `JP-${String(idx).padStart(3, '0')}`, `tooki/hojin:jcn:${String(1000000000000 + idx)}`),
    ),
    edges: [],
  });

  // Also test encrypted private pack 400 rejection on shard-summary
  const encKey = crypto.randomBytes(32);
  const privPack = await mod.sealPrivateSnapshotV2({
    entities: [baseEntities[0]],
    edges: [],
    oacSchemaCid: SCHEMA_CID,
    keyBytes32: encKey,
    snapshotEpoch: 1n,
  });

  const legacyCid = rawCid(legacyPack.carv2.archiveBytes);
  const nativeCid = rawCid(nativePack.carv2.archiveBytes);
  const gleifOnlyCid = rawCid(gleifOnlyPack.carv2.archiveBytes);
  const manyDomainCid = rawCid(manyDomainPack.carv2.archiveBytes);
  const privCid = rawCid(privPack.carv2.archiveBytes);

  const s = fakeStore();
  const edgeCache = new MemoryEdgeSegmentCache();
  const deps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache };

  for (const [cid, bytes] of [
    [legacyCid, legacyPack.carv2.archiveBytes],
    [nativeCid, nativePack.carv2.archiveBytes],
    [gleifOnlyCid, gleifOnlyPack.carv2.archiveBytes],
    [manyDomainCid, manyDomainPack.carv2.archiveBytes],
  ] as const) {
    assert.equal(
      (
        await handle(
          new Request(`https://yataverse.com/ontology/v2/packs/${cid}`, {
            method: 'PUT',
            body: bytes,
            headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
          }),
          ENV,
          deps,
        )
      ).status,
      201,
    );
  }
  s.objects.set(`ipld/snapshot-v2-packs/${privCid}`, Buffer.from(privPack.carv2.archiveBytes));

  // Query all 5 snake_case aliases + 6 domain columns on BOTH legacy and native shards
  for (const [tbl, expectedKey, expectedCountry, expectedExtId, expectedCofog] of [
    ['hojin_tooki_jittai', 'jcn:1000012160153', 'JP', '1000012160153', null],
    ['sekai_seisai_shitei', 'sanction:SDN-777', null, 'SDN-777', null],
    ['sekai_hojin_kihon', 'lei:21380076YXF6KFRJMP45', 'US', '21380076YXF6KFRJMP45', null],
    ['hojin_kanpo_kokoku', 'jcn:2000012160999', 'JP', '2000012160999', null],
    ['kokka_chotatsu_anken', 'GOV-55', 'JP', 'GOV-55', '01.1'],
  ] as const) {
    const q = `SELECT entity_key, country_iso2, external_id, parent_key, cofog_code, numeric_value FROM ${tbl}`;
    const legRes = await handle(
      new Request(`https://yataverse.com/ontology/v2/sql/${legacyCid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql: q }),
      }),
      ENV,
      deps,
    );
    assert.equal(legRes.status, 200);
    const legJson = await legRes.json();
    assert.deepEqual(legJson.rows, [
      {
        entity_key: expectedKey,
        country_iso2: expectedCountry,
        external_id: expectedExtId,
        parent_key: null,
        cofog_code: expectedCofog,
        numeric_value: null,
      },
    ]);

    const natRes = await handle(
      new Request(`https://yataverse.com/ontology/v2/sql/${nativeCid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql: q }),
      }),
      ENV,
      deps,
    );
    assert.equal(natRes.status, 200);
    const natJson = await natRes.json();
    assert.equal(natJson.rowCount, 1);
    assert.equal(natJson.rows[0].external_id, expectedExtId);
    if (tbl === 'kokka_chotatsu_anken') {
      assert.equal(natJson.rows[0].parent_key, 'jp:cabinet:gov');
      assert.equal(natJson.rows[0].numeric_value, 123456);
    }
  }

  // Multi-shard POST /ontology/v2/sql with shardHints prunes gleifOnlyCid when querying hojin_tooki_jittai!
  const multiRes = await handle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [legacyCid, gleifOnlyCid],
        sql: 'SELECT entity_key, external_id FROM hojin_tooki_jittai ORDER BY eid ASC',
        shardHints: [
          { packCid: legacyCid, entityClasses: [':hojin/HojinTookiJittai', ':sekai-hojin/SekaiHojinKihon'] },
          { packCid: gleifOnlyCid, entityClasses: [':sekai-hojin/SekaiHojinKihon'] },
        ],
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(multiRes.status, 200, await multiRes.clone().text());
  const multiJson = await multiRes.json();
  assert.equal(multiJson.shardsTotal, 2);
  assert.equal(multiJson.shardsPruned, 1);
  assert.equal(multiJson.shardsScanned, 1);
  assert.deepEqual(multiJson.rows, [{ entity_key: 'jcn:1000012160153', external_id: '1000012160153' }]);

  // GET & HEAD /ontology/v2/shard-summary/<packCid> on new, legacy, and >200-domain shards
  for (const cid of [nativeCid, legacyCid]) {
    const sumRes = await handle(new Request(`https://yataverse.com/ontology/v2/shard-summary/${cid}`), ENV, deps);
    assert.equal(sumRes.status, 200);
    const sumJson = await sumRes.json();
    assert.equal(sumJson.ok, true);
    assert.equal(sumJson.packCid, cid);
    assert.equal(sumJson.entityCount, 5);
    assert.equal(sumJson.edgeCount, 0);
    assert.equal(sumJson.minEid, 1);
    assert.equal(sumJson.maxEid, 5);
    assert.equal(sumJson.minByteSize, 510);
    assert.equal(sumJson.maxByteSize, 550);
    assert.equal(sumJson.entityClasses.length, 5);
    assert.equal(sumJson.entityDomainsCount, 4);
    assert.equal(sumJson.entityDomainsTruncated, false);
    assert.ok(Array.isArray(sumJson.entityDomains));
  }

  const headSum = await handle(
    new Request(`https://yataverse.com/ontology/v2/shard-summary/${nativeCid}`, { method: 'HEAD' }),
    ENV,
    deps,
  );
  assert.equal(headSum.status, 200);
  assert.equal(await headSum.text(), '');

  const bigDomSumRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/shard-summary/${manyDomainCid}`),
    ENV,
    deps,
  );
  assert.equal(bigDomSumRes.status, 200);
  const bigDomJson = await bigDomSumRes.json();
  assert.equal(bigDomJson.entityDomainsCount, 210);
  assert.equal(bigDomJson.entityDomainsTruncated, true);
  assert.equal('entityDomains' in bigDomJson, false);

  // READ_DENY_CIDS 451 with 0 B2 reads / 0 EdgeCache touches; encrypted pack 400; POST 405
  let cacheSpyCalls = 0;
  const spyEdgeCache = {
    async match() {
      cacheSpyCalls += 1;
      return undefined;
    },
    async put() {
      cacheSpyCalls += 1;
    },
  };
  const logsBeforeDeny = s.log.length;
  const denySum = await handle(
    new Request(`https://yataverse.com/ontology/v2/shard-summary/${nativeCid}`),
    { ...ENV, READ_DENY_CIDS: nativeCid },
    { fetchImpl: s.fetchImpl, now: NOW, edgeCache: spyEdgeCache },
  );
  assert.equal(denySum.status, 451);
  assert.equal(s.log.length, logsBeforeDeny);
  assert.equal(cacheSpyCalls, 0);

  const privSum = await handle(new Request(`https://yataverse.com/ontology/v2/shard-summary/${privCid}`), ENV, deps);
  assert.equal(privSum.status, 400);
  assert.equal((await privSum.json()).error, 'encrypted-pack-requires-private-route');

  const postSum = await handle(
    new Request(`https://yataverse.com/ontology/v2/shard-summary/${nativeCid}`, { method: 'POST' }),
    ENV,
    deps,
  );
  assert.equal(postSum.status, 405);
});

// ── 13. Step 4: PUT /ontology/v2/packs + POST /ontology/v2/index-lookup ──────

test('Step 4: PUT inverted index CARv2 pack + POST /ontology/v2/index-lookup <=2 Range reads, edge cache, prefix limit, and fail-closed errors', async () => {
  const mod = await import('../src/snapshot-v2/index.mts');
  const { createNodeZstdCodec } = await import('../src/snapshot-v2/zstd-node-codec.mts');
  const zstd = createNodeZstdCodec();

  const packCids = [
    mod.encodeRawBlock(mod.encodeUtf8('worker-idx-shard-0')).cid,
    mod.encodeRawBlock(mod.encodeUtf8('worker-idx-shard-1')).cid,
  ];
  const entries = new Map<string, Array<{ packCid: string; eid: bigint; class: string; domain: string; kind: string }>>();
  for (let i = 0; i < 16000; i++) {
    const h1 = (Math.imul(i + 1, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
    const h2 = (Math.imul(i + 7, 0xc2b2ae35) ^ 0x27d4eb2f) >>> 0;
    const h3 = Math.imul(h1 ^ i, 0x165667b1) >>> 0;
    const hex = h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + h3.toString(16).padStart(4, '0');
    entries.set(`lei:${hex}`, [
      { packCid: packCids[i % 2], eid: BigInt(i + 1), class: ':sekai-hojin/SekaiHojinKihon', domain: 'gleif:US', kind: 'lei' },
    ]);
  }
  entries.set('lei:21380076yxf6kfrjmp45', [
    { packCid: packCids[0], eid: 42n, class: ':sekai-hojin/SekaiHojinKihon', domain: 'gleif:US', kind: 'lei' },
  ]);
  entries.set('jcn:1000012160153', [
    { packCid: packCids[1], eid: 3n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'jcn' },
  ]);

  const packed = mod.packInvertedIndexCarV2(entries, { bucketCount: 64, compression: zstd });
  assert.ok(packed.carv2.archiveBytes.length > 256 * 1024);
  const indexPackCid = rawCid(packed.carv2.archiveBytes);

  // Also put a regular snapshot-v2 pack to verify non-index pack 400 rejection
  const snapPack = mod.writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: buildDataset(4, 'nonidx').entities,
    edges: [],
  });
  const snapPackCid = rawCid(snapPack.carv2.archiveBytes);

  const s = fakeStore();
  const coldDeps = { fetchImpl: s.fetchImpl, now: NOW };
  const putIdx = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${indexPackCid}`, {
      method: 'PUT',
      body: packed.carv2.archiveBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    coldDeps,
  );
  assert.equal(putIdx.status, 201, await putIdx.clone().text());
  const putIdxJson = await putIdx.json();
  assert.equal(putIdxJson.ok, true);
  assert.equal(putIdxJson.manifestCid, packed.rootCid);
  assert.equal(putIdxJson.stats.schema, mod.INVERTED_INDEX_SCHEMA);
  assert.equal(putIdxJson.stats.compression, 'zstd');
  assert.equal(putIdxJson.stats.fullTextBytesHeld, 0);
  assert.equal(putIdxJson.stats.piiExcluded, true);
  assert.equal(putIdxJson.stats.r2Used, false);

  await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${snapPackCid}`, {
      method: 'PUT',
      body: snapPack.carv2.archiveBytes,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
    }),
    ENV,
    coldDeps,
  );

  // Cold single-key lookup without edgeCache -> <= 2 B2 Range requests
  const coldSingle = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['LEI:21380076YXF6KFRJMP45'] }),
    }),
    ENV,
    coldDeps,
  );
  assert.equal(coldSingle.status, 200, await coldSingle.clone().text());
  const coldJson = await coldSingle.json();
  assert.equal(coldJson.ok, true);
  assert.equal(coldJson.schema, mod.INVERTED_INDEX_SCHEMA);
  assert.equal(coldJson.totalMatches, 1);
  assert.equal(coldJson.truncated, false);
  assert.ok(coldJson.telemetry.rangeRequests <= 2, `expected <= 2 Range reads, got ${coldJson.telemetry.rangeRequests}`);
  assert.equal(coldJson.matchesByKey['lei:21380076yxf6kfrjmp45'][0].eid, 42);

  // Edge cache warm hit -> 0 B2 Range requests
  const edgeCache = new MemoryEdgeSegmentCache();
  const warmDeps = { fetchImpl: s.fetchImpl, now: NOW, edgeCache };
  const primeRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['LEI:21380076YXF6KFRJMP45'] }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(primeRes.status, 200);
  const logsBeforeWarm = s.log.length;
  const warmHit = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['LEI:21380076YXF6KFRJMP45'] }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(warmHit.status, 200);
  assert.equal((await warmHit.json()).telemetry.rangeRequests, 0);
  assert.equal(Number(warmHit.headers.get(HEADER_B2_RANGE_REQUESTS)), 0);
  assert.equal(s.log.length, logsBeforeWarm);

  // Batch keys + prefix & limit
  const batchRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['lei:21380076yxf6kfrjmp45', 'jcn:1000012160153', 'lei:missing'] }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(batchRes.status, 200);
  const batchJson = await batchRes.json();
  assert.equal(batchJson.totalMatches, 2);
  assert.deepEqual(batchJson.matchesByKey['lei:missing'], []);

  const prefixRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prefix: 'lei:', limit: 5 }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(prefixRes.status, 200);
  const prefixJson = await prefixRes.json();
  assert.equal(prefixJson.totalMatches, 5);
  assert.equal(prefixJson.truncated, true);

  // Fail-closed controls: READ_DENY_CIDS 451 before cache/B2, bad CID 400, non-index pack 400, missing pack 404, GET 405
  let spyCalls = 0;
  const spyCache = { async match() { spyCalls += 1; return undefined; }, async put() { spyCalls += 1; } };
  const logsBeforeDeny = s.log.length;
  const denyIdx = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['lei:21380076yxf6kfrjmp45'] }),
    }),
    { ...ENV, READ_DENY_CIDS: indexPackCid },
    { fetchImpl: s.fetchImpl, now: NOW, edgeCache: spyCache },
  );
  assert.equal(denyIdx.status, 451);
  assert.equal(s.log.length, logsBeforeDeny);
  assert.equal(spyCalls, 0);

  const badCidRes = await handle(
    new Request('https://yataverse.com/ontology/v2/index-lookup/notacid', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['a'] }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(badCidRes.status, 400);

  const nonIdxRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${snapPackCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['a'] }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(nonIdxRes.status, 400);
  assert.equal((await nonIdxRes.json()).error, ':inverted-index/invalid-root');

  const missingCid = rawCid(Buffer.from('missing-inverted-index-pack'));
  const missingRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${missingCid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keys: ['a'] }),
    }),
    ENV,
    warmDeps,
  );
  assert.equal(missingRes.status, 404);

  const getRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/index-lookup/${indexPackCid}`, { method: 'GET' }),
    ENV,
    warmDeps,
  );
  assert.equal(getRes.status, 405);
});
