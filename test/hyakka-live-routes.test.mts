import test from 'node:test';
import assert from 'node:assert/strict';
import { writeSnapshotV2, encodeRawBlock, encodeUtf8, CidLink, ExactF64, type EntityRecord, type EdgeRecord } from '../src/snapshot-v2/index.mts';
import { rawCid } from '../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import { handle } from '../worker/src/index.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';
import {
  HYAKKA_BASIS_CID,
  HYAKKA_MANIFEST_CID,
  HYAKKA_SHARD_MANIFESTS,
  filterHyakkaRows,
  hyakkaPackDataFromTables,
  validateHyakkaSql,
  type DenyError,
} from '../worker/src/hyakka-live.mts';
import {
  HYAKKA_JAWIKI_20261201_COUNTS,
  HYAKKA_JAWIKI_20261201_DATASET_ID,
  HYAKKA_JAWIKI_20261201_MANIFEST_BYTES,
  HYAKKA_JAWIKI_20261201_MANIFEST_SHA256,
  HYAKKA_JAWIKI_20261201_MAX_SHARD_BYTES,
  HYAKKA_JAWIKI_20261201_SET_COUNTS,
  HYAKKA_JAWIKI_20261201_SHARDS,
  HYAKKA_JAWIKI_20261201_SHARDS_SUBPATH,
  HYAKKA_JAWIKI_20261201_SHARD_COUNT,
  HYAKKA_JAWIKI_20261201_TOTAL_BYTES,
} from '../worker/src/hyakka-jawiki-shards.generated.mts';
import { getDomainEntry, domainCatalogSummary } from '../ontology/catalog/domain-catalog.mts';

const SCHEMA_CID = new CidLink('bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy', ':cid/ontology');

function entity(eid: number, name: string, domain: string, relPath: string): EntityRecord {
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('hyakka-source')).cid, ':cid/source-form');
  return { eid: BigInt(eid), entityClass: ':hyakka-chishiki/HyakkaChishikiRow', name, domain, relPath, byteSize: BigInt(name.length + 40), lineCount: 1n, symbolCount: 3n, exportCount: 1n, commentRatio: ExactF64.fromNumber(1), isPureForm: true, hasExports: true, sourceCid: srcCid, txEpoch: 1n };
}

async function setupHyakkaPack() {
  const entities: EntityRecord[] = [
    entity(5, 'Japanese Wikipedia Title', 'jawiki', 'article/Q5287'),
    entity(6, 'Japanese', 'wikidata', 'wikidata/Q5287'),
    entity(7, 'Sony', 'enwiki', 'article/Q41187'),
    entity(8, 'Sony Group', 'wikidata', 'wikidata/Q41187'),
  ];
  const edges: EdgeRecord[] = [
    { srcEid: 5n, relKind: ':kotoba/requires', dstEid: 6n },
    { srcEid: 6n, relKind: ':kotoba/requires', dstEid: 8n },
  ];
  const written = writeSnapshotV2({ oacSchemaCid: SCHEMA_CID, entities, edges, profile: { includeColumnDag: true, includePagedCsr: true } });
  const archive = written.carv2.archiveBytes;
  const packCid = rawCid(archive);
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const putRes = await handle(new Request('https://yataverse.com/ontology/v2/packs/' + packCid, { method: 'PUT', body: archive, headers: { authorization: 'Bearer ' + TOKEN, 'content-type': CAR_CONTENT_TYPE } }), ENV, deps);
  assert.equal(putRes.status, 201, await putRes.clone().text());
  return { s, deps, packCid, manifestCid: written.manifestCid, entities, edges };
}

test('AWAI-4676 / AWAI-5024 registry and catalog promotion', () => {
  assert.equal(HYAKKA_SHARD_MANIFESTS.length, 2);
  const pack = HYAKKA_SHARD_MANIFESTS[0]!;
  assert.equal(pack.kind, 'snapshot-v2-pack');
  if (pack.kind === 'snapshot-v2-pack') {
    assert.equal(pack.packCid, HYAKKA_BASIS_CID);
    assert.equal(pack.manifestCid, HYAKKA_MANIFEST_CID);
    assert.equal(pack.entityCount, 54);
    assert.equal(pack.edgeCount, 82);
  }
  const jawiki = HYAKKA_SHARD_MANIFESTS[1]!;
  assert.equal(jawiki.kind, 'b2-ndjson-gz-shards');
  if (jawiki.kind === 'b2-ndjson-gz-shards') {
    assert.equal(jawiki.shardId, HYAKKA_JAWIKI_20261201_DATASET_ID);
    assert.equal(jawiki.shardCount, 525);
    assert.equal(jawiki.totalShardBytesCompressed, 1197462769);
    assert.equal(jawiki.maxShardBytesCompressed, 7582997);
    assert.equal(jawiki.manifestSha256, '2ca793cd4c521f092d2696bbab9e8606c7a9f3975cb420c4b58e84a5b4782e9b');
    assert.equal(jawiki.manifestBytes, 128240);
    assert.equal(jawiki.licenseSpdx, 'CC-BY-SA-4.0');
    assert.equal(jawiki.b2BackedOnly, true);
    assert.equal(jawiki.r2Used, false);
    assert.equal(jawiki.counts.pagelinksResolvedMainspace, 160582846);
    assert.equal(jawiki.counts.mainspaceArticles, 1530570);
    assert.equal(jawiki.counts.qidBoundPages, 1914115);
    assert.equal(jawiki.counts.langlinkRowsTotal, 18314150);
    assert.equal(jawiki.counts.redirectRowsMainspace, 957987);
  }
  const entry = getDomainEntry('wikipedia-hyakka');
  assert.ok(entry);
  assert.equal(entry.queryability, 'live-snapshot');
  assert.equal(entry.entityCount, 3448);
  assert.equal(entry.shardCount, 525);
  assert.equal(entry.bytesStored, 1197462769);
  assert.equal(domainCatalogSummary().knownShardCount, 1501);
  assert.ok(domainCatalogSummary().queryableNowDomains.includes('wikipedia-hyakka'));
  assert.ok(!domainCatalogSummary().metadataOnlyDomains.includes('wikipedia-hyakka'));
});

test('AWAI-5024 generated jawiki shard manifest table integrity', () => {
  assert.equal(HYAKKA_JAWIKI_20261201_SHARDS.length, HYAKKA_JAWIKI_20261201_SHARD_COUNT);
  assert.equal(HYAKKA_JAWIKI_20261201_SHARD_COUNT, 525);
  const seen = new Set<string>();
  const setCounts: Record<string, number> = {};
  let totalBytes = 0;
  let maxBytes = 0;
  for (const s of HYAKKA_JAWIKI_20261201_SHARDS) {
    assert.ok(!seen.has(s.file), 'duplicate shard file: ' + s.file);
    seen.add(s.file);
    assert.match(s.file, /^[a-z][a-z0-9_]*-\d{5}\.ndjson\.gz$/);
    assert.match(s.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(s.rows) && s.rows > 0, s.file);
    assert.ok(Number.isSafeInteger(s.bytesCompressed) && s.bytesCompressed > 0, s.file);
    setCounts[s.entity] = (setCounts[s.entity] ?? 0) + 1;
    totalBytes += s.bytesCompressed;
    if (s.bytesCompressed > maxBytes) maxBytes = s.bytesCompressed;
  }
  assert.equal(totalBytes, HYAKKA_JAWIKI_20261201_TOTAL_BYTES);
  assert.equal(maxBytes, HYAKKA_JAWIKI_20261201_MAX_SHARD_BYTES);
  assert.deepEqual(setCounts, HYAKKA_JAWIKI_20261201_SET_COUNTS);
  assert.deepEqual(setCounts, {
    wikipedia_article: 10,
    wikipedia_qid: 5,
    wikipedia_pagelink: 460,
    wikipedia_langlink: 48,
    wikipedia_redirect: 2,
  });
  assert.equal(HYAKKA_JAWIKI_20261201_COUNTS.pagelinksResolvedMainspace, 160582846);
  assert.equal(HYAKKA_JAWIKI_20261201_MANIFEST_BYTES, 128240);
  assert.equal(HYAKKA_JAWIKI_20261201_MANIFEST_SHA256, '2ca793cd4c521f092d2696bbab9e8606c7a9f3975cb420c4b58e84a5b4782e9b');
});

test('AWAI-4676 sql validation fails closed on writes and unknown tables', () => {
  assert.equal(validateHyakkaSql('SELECT COUNT(*) AS n FROM entities'), 'SELECT COUNT(*) AS n FROM entities');
  for (const sql of ['DROP TABLE entities', 'DELETE FROM entities', 'INSERT INTO entities VALUES (1)', "SELECT * FROM entities; DROP TABLE entities", 'SELECT * FROM secrets']) {
    assert.throws(() => validateHyakkaSql(sql), (e: unknown) => (e as DenyError).status === 400);
  }
});

test('AWAI-4676 live objects routes serve rows, pagination, filters, detail backlinks and licenses', async () => {
  const { deps, packCid, manifestCid } = await setupHyakkaPack();
  // The hermetic pack has a different CID than the production allowlist, so
  // exercise the pure mapping and filter layer directly for row semantics,
  // and exercise fail-closed behaviour through the worker route below.
  assert.notEqual(packCid, HYAKKA_BASIS_CID);
  assert.ok(manifestCid.startsWith('bafy'));
  const rows = [
    { eid: 5, class: ':hyakka-chishiki/HyakkaChishikiRow', name: 'Japanese Wikipedia Title', domain: 'jawiki', rel_path: 'article/Q5287', source_cid: 'x' },
    { eid: 6, class: ':hyakka-chishiki/HyakkaChishikiRow', name: 'Japanese', domain: 'wikidata', rel_path: 'wikidata/Q5287', source_cid: 'x' },
  ];
  const data = hyakkaPackDataFromTables({ manifestCid: HYAKKA_MANIFEST_CID, encryptionMode: 'none', entities: rows, edges: [{ src_eid: 5, rel_kind: ':kotoba/requires', dst_eid: 6 }], sqlTables: new Map() });
  assert.equal(data.rows.length, 2);
  assert.equal(data.rows[0]!.licenseSpdx, 'CC-BY-SA-4.0');
  assert.equal(data.rows[1]!.licenseSpdx, 'CC0-1.0');
  assert.equal(filterHyakkaRows(data.rows, { site: 'wikidata' }).length, 1);
  assert.equal(filterHyakkaRows(data.rows, { q: 'japanese' }).length, 2);
  assert.equal(filterHyakkaRows(data.rows, { qid: 'Q5287' }).length, 2);
  const page = filterHyakkaRows(data.rows, { type: 'WikipediaArticle' }).slice(0, 1);
  assert.equal(page.length, 1);
  assert.equal(page[0]!.objectType, 'WikipediaArticle');
  const detail = data.rows.find((r) => r.objectType === 'WikipediaArticle' && r.primaryKey === 'Q5287');
  assert.ok(detail);
  assert.equal(data.edges.filter((e) => e.srcEid === detail!.eid).length, 1);
  assert.throws(() => filterHyakkaRows(data.rows, { site: 'http://evil.example' }));
});

test('AWAI-4676 worker route fails closed for non-allowlisted pack state', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const res = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/objects?limit=10'), ENV, deps);
  assert.ok([404, 502, 503].includes(res.status), 'missing allowlisted pack must fail closed');
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.privatePacksExcluded, true);
  const badLimit = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/objects?limit=999'), ENV, deps);
  assert.ok([400, 502].includes(badLimit.status));
  const sqlRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: 'DROP TABLE entities' }) }), ENV, deps);
  assert.equal(sqlRes.status, 400);
});

test('AWAI-5024 shards listing route filters, paginates, attributes, and fails closed', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  const res = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards'), ENV, deps);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-hyakka-license-spdx'), 'CC-BY-SA-4.0');
  assert.match(res.headers.get('x-hyakka-attribution') ?? '', /Japanese Wikipedia contributors/);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.datasetId, 'jawiki-20261201');
  assert.equal(body.shardCount, 525);
  assert.equal(body.totalShardBytesCompressed, 1197462769);
  assert.equal(body.counts.pagelinksResolvedMainspace, 160582846);
  assert.equal(body.privatePacksExcluded, true);
  assert.equal(body.b2BackedOnly, true);
  assert.equal(body.r2Used, false);
  assert.equal(body.total, 525);
  assert.equal(body.limit, 50);
  assert.equal(body.offset, 0);
  assert.equal(body.shards.length, 50);
  assert.equal(body.shards[0].file, 'wikipedia_article-00001.ndjson.gz');
  assert.equal(body.shards[0].href, '/ontology/v1/domains/wikipedia-hyakka/shards/wikipedia_article-00001.ndjson.gz');
  assert.equal(s.log.length, 0, 'listing must not trigger B2 subrequests');

  const qidRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards?entity=wikipedia_qid&limit=50&offset=0'), ENV, deps);
  assert.equal(qidRes.status, 200);
  const qidBody = await qidRes.json();
  assert.equal(qidBody.total, 5);
  assert.equal(qidBody.shards.length, 5);
  assert.ok(qidBody.shards.every((x: { entity: string; licenseSpdx: string }) => x.entity === 'wikipedia_qid' && x.licenseSpdx === 'CC0-1.0'));

  const headRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards', { method: 'HEAD' }), ENV, deps);
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');

  const badEntity = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards?entity=bogus'), ENV, deps);
  assert.equal(badEntity.status, 400);
  const badLimit = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards?limit=9999'), ENV, deps);
  assert.equal(badLimit.status, 400);
  const emptyLimit = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards?limit='), ENV, deps);
  assert.equal(emptyLimit.status, 400);
  const badDataset = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards?dataset=other-20261201'), ENV, deps);
  assert.equal(badDataset.status, 404);
  const badMethod = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards', { method: 'POST' }), ENV, deps);
  assert.equal(badMethod.status, 405);
});

test('AWAI-5024 shard file route streams 200/206/HEAD/416 and blocks traversal/unknown fail-closed', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const target = HYAKKA_JAWIKI_20261201_SHARDS[0]!;
  assert.equal(target.file, 'wikipedia_article-00001.ndjson.gz');
  const b2Key = 'ipld/hyakka-chishiki/' + HYAKKA_JAWIKI_20261201_SHARDS_SUBPATH + target.file;
  const fixtureBytes = Buffer.alloc(target.bytesCompressed, 0x42);
  fixtureBytes[0] = 0x1f;
  fixtureBytes[1] = 0x8b;
  fixtureBytes[2] = 0x08;
  s.objects.set(b2Key, fixtureBytes);

  const headRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + target.file, { method: 'HEAD' }), ENV, deps);
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('content-length'), String(target.bytesCompressed));
  assert.equal(headRes.headers.get('content-type'), 'application/gzip');
  assert.equal(headRes.headers.get('content-encoding'), null);
  assert.equal(headRes.headers.get('etag'), '"' + target.sha256 + '"');
  assert.equal(headRes.headers.get('x-yataverse-sha256'), target.sha256);
  assert.equal(headRes.headers.get('x-hyakka-license-spdx'), 'CC-BY-SA-4.0');
  assert.match(headRes.headers.get('x-hyakka-attribution') ?? '', /Japanese Wikipedia contributors/);
  assert.equal(await headRes.text(), '');

  const rangeRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + target.file, {
    headers: { range: 'bytes=0-1023' },
  }), ENV, deps);
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-1023/' + target.bytesCompressed);
  assert.equal(rangeRes.headers.get('content-length'), '1024');
  assert.equal(rangeRes.headers.get('content-encoding'), null);
  const rangeBuf = new Uint8Array(await rangeRes.arrayBuffer());
  assert.equal(rangeBuf.length, 1024);
  assert.equal(rangeBuf[0], 0x1f);
  assert.equal(rangeBuf[1], 0x8b);

  const fullRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + target.file), ENV, deps);
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.headers.get('content-length'), String(target.bytesCompressed));
  const fullBuf = new Uint8Array(await fullRes.arrayBuffer());
  assert.equal(fullBuf.length, target.bytesCompressed);
  assert.equal(fullBuf[0], 0x1f);
  assert.equal(fullBuf[1], 0x8b);

  const badRangeRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + target.file, {
    headers: { range: 'bytes=999999999-' },
  }), ENV, deps);
  assert.equal(badRangeRes.status, 416);
  assert.equal(badRangeRes.headers.get('content-range'), 'bytes */' + target.bytesCompressed);

  // If-Range mismatch serves full 200.
  const mismatchIfRange = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + target.file, {
    headers: { range: 'bytes=0-15', 'if-range': '"0000"' },
  }), ENV, deps);
  assert.equal(mismatchIfRange.status, 200);
  assert.equal((await mismatchIfRange.arrayBuffer()).byteLength, target.bytesCompressed);

  // Negative cases must fail closed with zero B2 subrequests.
  const logsBeforeNegative = s.log.length;
  for (const badPath of ['..%2Fsecret', '%2e%2e%2fsecret', 'foo%2Fbar', '']) {
    const r = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + badPath), ENV, deps);
    assert.equal(r.status, 400, 'expected 400 for ' + badPath);
    const b = await r.json();
    assert.equal(b.ok, false);
  }
  for (const unknownPath of ['unknown-00001.ndjson.gz', 'not-a-shard.txt']) {
    const r = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + unknownPath), ENV, deps);
    assert.equal(r.status, 404, 'expected 404 for ' + unknownPath);
    const b = await r.json();
    assert.equal(b.ok, false);
  }
  for (const method of ['POST', 'DELETE']) {
    const r = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + target.file, { method }), ENV, deps);
    assert.equal(r.status, 405, 'expected 405 for ' + method);
  }
  assert.equal(s.log.length, logsBeforeNegative, 'negative shard requests must make zero B2 calls');

  // Allowlisted shard missing in B2 returns 404.
  const missingShard = HYAKKA_JAWIKI_20261201_SHARDS[1]!;
  const missingRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/wikipedia-hyakka/shards/' + missingShard.file), ENV, deps);
  assert.equal(missingRes.status, 404);
});

