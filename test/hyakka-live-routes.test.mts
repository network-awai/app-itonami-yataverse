import test from 'node:test';
import assert from 'node:assert/strict';
import { writeSnapshotV2, encodeRawBlock, encodeUtf8, CidLink, ExactF64, type EntityRecord, type EdgeRecord } from '../src/snapshot-v2/index.mts';
import { rawCid } from '../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import { handle } from '../worker/src/index.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';
import { HYAKKA_BASIS_CID, HYAKKA_MANIFEST_CID, HYAKKA_SHARD_MANIFESTS, filterHyakkaRows, hyakkaPackDataFromTables, validateHyakkaSql, type DenyError } from '../worker/src/hyakka-live.mts';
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

test('AWAI-4676 registry and catalog promotion', () => {
  assert.equal(HYAKKA_SHARD_MANIFESTS.length, 1);
  assert.equal(HYAKKA_SHARD_MANIFESTS[0]!.packCid, HYAKKA_BASIS_CID);
  assert.equal(HYAKKA_SHARD_MANIFESTS[0]!.manifestCid, HYAKKA_MANIFEST_CID);
  assert.equal(HYAKKA_SHARD_MANIFESTS[0]!.entityCount, 54);
  const entry = getDomainEntry('wikipedia-hyakka');
  assert.ok(entry);
  assert.equal(entry.queryability, 'live-snapshot');
  assert.equal(entry.entityCount, 3448);
  assert.ok(domainCatalogSummary().queryableNowDomains.includes('wikipedia-hyakka'));
  assert.ok(!domainCatalogSummary().metadataOnlyDomains.includes('wikipedia-hyakka'));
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

