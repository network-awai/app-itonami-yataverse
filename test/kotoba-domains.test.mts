import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { executeSql } from '../src/ontology-sql.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import { buildDomainSnapshot, parseModule, tupleChecksum } from '../src/kotoba-domain-sql.mts';
import { check, moduleQueries, REGISTRY, observedRelation, type Registry } from '../scripts/kotoba-domains.mts';
import { checkWave3Shards, SHARDS_MANIFEST_PATH, type ShardedWave3Manifest } from '../scripts/jinbutsu-wave3-shards.mts';
import { clearSnapshotCache, loadSnapshotFromStore } from '../worker/src/ontology.mts';

const MOD = `(ontology test-domain
  (meta (:version "1") (:meaning "test"))
  (class :td/Kikan (:required [:kikan-id :meisho]) (:optional [:jotai]))
  (class :td/Madoguchi (:required [:madoguchi-id :kikan-ref]))
  (property :td/kikan-id (:domain :td/Kikan) (:range :xsd/string) (:cardinality :one) (:identity-role :primary-key))
  (property :td/meisho (:domain :td/Kikan) (:range :xsd/string) (:cardinality :one))
  (property :td/jotai (:domain :td/Kikan) (:range :xsd/string) (:allowed-values ["kakunin" "mikakunin"]))
  (property :td/madoguchi-id (:domain :td/Madoguchi) (:range :xsd/string) (:identity-role :primary-key))
  (property :td/kikan-ref (:domain :td/Madoguchi) (:range :xsd/string) (:cardinality :one))
  (relation :td/madoguchi-kikan (:domain :td/Madoguchi) (:range :td/Kikan) (:foreign-key :kikan-ref))
  (instance :td/Kikan :k.a (:kikan-id "k:a") (:meisho "A") (:jotai "kakunin"))
  (instance :td/Kikan :k.b (:kikan-id "k:b") (:meisho "B"))
  (class :td/Ninki (:required [:ninki-id]))
  (property :td/ninki-id (:domain :td/Ninki) (:range :xsd/string) (:identity-role :primary-key))
  (instance :td/Madoguchi :m.1 (:madoguchi-id "m:1") (:kikan-ref "k:a")))`;
const ROOT = path.join(import.meta.dirname, '..');
const PROV = { repo: 'network-awai/network-awai-apex', commit: 'abc', path: 'ontology/domains/test-domain.kotoba', sha256: 'x' };

test('a domain module becomes schema metadata plus one table per class; absent optionals stay NULL', () => {
  const mod = parseModule(MOD);
  assert.equal(mod.classes.length, 3);
  assert.equal(mod.instances.length, 3);
  const snap = buildDomainSnapshot(mod, PROV);
  const s = verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  const lim = { maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 1 << 22 };
  const kurasu = executeSql(s, 'SELECT apiName, instances FROM KotobaKurasu ORDER BY apiName', { limits: lim }).rows as any[];
  assert.equal(kurasu.length, 3);
  const empty = executeSql(s, 'SELECT ninkiId FROM Ninki', { limits: lim });
  assert.deepEqual([empty.rows.length, empty.columns], [0, ['ninkiId']], 'a class the module states no instance of is an empty table with its declared columns');
  const j = executeSql(s, 'SELECT m.madoguchiId, k.meisho FROM Madoguchi m JOIN Kikan k ON k.kikanId = m.kikanRef', { limits: lim }).rows as any[];
  assert.equal(j.length, 1);
  const unknown = executeSql(s, 'SELECT kikanId FROM Kikan WHERE jotai IS NULL', { limits: lim }).rows as any[];
  assert.equal(unknown.length, 1, 'a missing value is NULL, never invented');
});

test('a sekai-related module records the observed-data epoch and never copies its rows', () => {
  const observed = { epoch: 'bafyepoch', asOf: '2026-12-17', tables: [{ dataset: 'koshoku', table: 'Ninki', count: 99, sha256: 'aa' }, { dataset: 'koshoku', table: 'KoshokuWaku', count: 975, sha256: 'bb' }] };
  const mod = parseModule(MOD);
  const snap = buildDomainSnapshot(mod, PROV, observed);
  const s = verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  const lim = { maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 1 << 22 };
  const k = executeSql(s, 'SELECT sekaiTable, apiName, sekaiCount, moduleInstances, role FROM KotobaKansoku ORDER BY sekaiTable', { limits: lim }).rows as any[];
  assert.deepEqual(k.map((r) => [r.sekaiTable, r.apiName, r.sekaiCount, r.moduleInstances]), [['KoshokuWaku', null, 975, null], ['Ninki', 'Ninki', 99, 0]]);
  assert.equal((executeSql(s, 'SELECT COUNT(*) AS n FROM Ninki', { limits: lim }).rows as any[])[0].n, 0, 'the 99 observed rows stay in sekai');
  assert.notEqual(snap.basisCid, buildDomainSnapshot(mod, PROV).basisCid);
  // the five sekai-related modules resolve against the committed canonical pointer
  for (const m of ['gaika-junbi', 'jyuyo-infra', 'koshoku', 'travel-collector', 'tsuka-kawase']) assert.ok(observedRelation(m)!.tables.length > 0, m);
  assert.equal(observedRelation('keiji-tetsuzuki'), undefined);
});

test('relation joins carry the count the module implies', () => {
  const qs = moduleQueries(parseModule(MOD));
  const j = qs.find((q) => q.name === 'join:madoguchi-kikan')!;
  assert.equal(j.expectedN, 1);
  assert.match(j.sql, /FROM Madoguchi f JOIN Kikan t ON t\.kikanId = f\.kikanRef/);
});

test('the tuple checksum is order independent and sensitive to values', () => {
  const a = tupleChecksum([['x', 1], ['y', null]]);
  assert.deepEqual(a, tupleChecksum([['y', null], ['x', 1]]));
  assert.notEqual(a.sha256, tupleChecksum([['x', 1], ['y', 'z']]).sha256);
});

test('every apex domain module is persisted or pending with a reason', () => {
  // the committed registry passes; an unknown new module is reported, not ignored
  assert.deepEqual(check(), []);
  const reg = JSON.parse(fs.readFileSync(REGISTRY, 'utf8')) as Registry;
  const names = Object.keys(reg.modules);
  assert.equal(names.length, 26, '26 apex domain modules are persisted');
  // JUN-1870: keiji-tetsuzuki v3; JUN-1872: kokusai-cyber-sousa Wave 2 (osdk.v2); AWAI-4704: intellectual-lineage v1; JUN-1880/JUN-1893: keishicho-sosa-twin (osdk.v2); JUN-1882: shiteki-jinmyaku-e2ee v1; AWAI-4760/AWAI-5028/AWAI-5112: jinbutsu-chishiki Wave 3
  assert.equal(reg.modules['keiji-tetsuzuki'].counts.instances, 256);
  assert.equal(reg.modules['kokusai-cyber-sousa'].counts.instances, 462);
  assert.equal(reg.modules['kokusai-cyber-sousa'].counts.KotobaZokusei, 66);
  assert.equal(reg.modules['intellectual-lineage'].commit, '220622ea0d3fc542254be2e84fc36abe62fe145c');
  assert.equal(reg.modules['intellectual-lineage'].counts.instances, 656);
  assert.equal(reg.modules['intellectual-lineage'].counts.KotobaKurasu, 7);
  assert.equal(reg.modules['intellectual-lineage'].counts.KotobaZokusei, 63);
  assert.equal(reg.modules['intellectual-lineage'].counts.KotobaKankei, 9);
  assert.equal(reg.modules['intellectual-lineage'].counts.emptyTables, 0);
  assert.equal(reg.modules['keishicho-sosa-twin'].commit, '1c7e9d1e48b8aedf3793ca9299e25663f4513f01');
  assert.equal(reg.modules['keishicho-sosa-twin'].counts.instances, 380);
  assert.equal(reg.modules['keishicho-sosa-twin'].counts.KotobaKurasu, 10);
  assert.equal(reg.modules['keishicho-sosa-twin'].counts.KotobaZokusei, 99);
  assert.equal(reg.modules['keishicho-sosa-twin'].counts.KotobaKankei, 8);
  assert.equal(reg.modules['keishicho-sosa-twin'].counts.tables, 10);
  assert.equal(reg.modules['keishicho-sosa-twin'].counts.emptyTables, 0);
  const krb = JSON.parse(fs.readFileSync(path.join(ROOT, reg.modules['keishicho-sosa-twin'].readback), 'utf8'));
  assert.equal(krb.live, true);
  assert.equal(krb.allMatch, true);
  assert.equal(krb.guards.r2Used, false);
  const kcounts = Object.fromEntries((krb.classes as { objectType: string; sqlCount: number }[]).map((c) => [c.objectType, c.sqlCount]));
  assert.deepEqual(
    {
      Keisatsusho: kcounts.Keisatsusho,
      SoshikiBusho: kcounts.SoshikiBusho,
      TetsuzukiEdge: kcounts.TetsuzukiEdge,
      JikenBunya: kcounts.JikenBunya,
      Shutten: kcounts.Shutten,
      Mikakunin: kcounts.Mikakunin,
      YakuwariShoku: kcounts.YakuwariShoku,
      KengenLink: kcounts.KengenLink,
      MadoguchiDenwa: kcounts.MadoguchiDenwa,
      ReorgSnapshot: kcounts.ReorgSnapshot,
    },
    {
      Keisatsusho: 102,
      SoshikiBusho: 78,
      TetsuzukiEdge: 43,
      JikenBunya: 9,
      Shutten: 46,
      Mikakunin: 11,
      YakuwariShoku: 21,
      KengenLink: 44,
      MadoguchiDenwa: 22,
      ReorgSnapshot: 4,
    },
  );
  const kjoins = Object.fromEntries((krb.queries as { name: string; n?: number }[]).filter((q) => q.name.startsWith('join:')).map((q) => [q.name, q.n]));
  assert.deepEqual(kjoins, {
    'join:parent-busho': 68,
    'join:keisatsusho-homen': 102,
    'join:edge-from': 43,
    'join:edge-to': 43,
    'join:shoku-busho': 21,
    'join:kengen-from': 44,
    'join:kengen-to': 44,
    'join:denwa-busho': 22,
  });
  assert.equal(reg.modules['shiteki-jinmyaku-e2ee'].commit, '283e1193ea6de6e7c7731375cecfdf9b5b28d37b');
  assert.equal(reg.modules['shiteki-jinmyaku-e2ee'].counts.instances, 38);
  assert.equal(reg.modules['shiteki-jinmyaku-e2ee'].counts.KotobaKurasu, 11);
  assert.equal(reg.modules['shiteki-jinmyaku-e2ee'].counts.KotobaZokusei, 90);
  assert.equal(reg.modules['shiteki-jinmyaku-e2ee'].counts.KotobaKankei, 5);
  assert.equal(reg.modules['shiteki-jinmyaku-e2ee'].counts.emptyTables, 0);
  assert.equal(reg.modules['jinbutsu-chishiki'].commit, '2fafc7a36c7678ec00d03411e22cae0c61ee5825');
  assert.equal(reg.modules['jinbutsu-chishiki'].sha256, '1af656ab35fd3bee0cfd9f35492e75e4fb8e32552af3783e3947b5d792176174');
  assert.equal(reg.modules['jinbutsu-chishiki'].counts.instances, 3165);
  assert.equal(reg.modules['jinbutsu-chishiki'].counts.KotobaKurasu, 9);
  assert.equal(reg.modules['jinbutsu-chishiki'].counts.KotobaZokusei, 101);
  assert.equal(reg.modules['jinbutsu-chishiki'].counts.KotobaKankei, 10);
  assert.equal(reg.modules['jinbutsu-chishiki'].counts.tables, 9);
  assert.equal(reg.modules['jinbutsu-chishiki'].counts.emptyTables, 0);
  const jrb = JSON.parse(fs.readFileSync(path.join(ROOT, reg.modules['jinbutsu-chishiki'].readback), 'utf8'));
  assert.equal(jrb.live, true);
  assert.equal(jrb.allMatch, true);
  assert.equal(jrb.guards.r2Used, false);
  assert.equal(jrb.guards.piiExcluded, true);
  const jcounts = Object.fromEntries((jrb.classes as { objectType: string; sqlCount: number }[]).map((c) => [c.objectType, c.sqlCount]));
  assert.deepEqual(
    {
      JinbutsuBunya: jcounts.JinbutsuBunya,
      Jinbutsu: jcounts.Jinbutsu,
      Soshiki: jcounts.Soshiki,
      ShozokuKankei: jcounts.ShozokuKankei,
      EikyoFactoid: jcounts.EikyoFactoid,
      JinbutsuShutten: jcounts.JinbutsuShutten,
      KenkyuKonkyo: jcounts.KenkyuKonkyo,
      KouhyouShisanFactoid: jcounts.KouhyouShisanFactoid,
      JinbutsuJireki: jcounts.JinbutsuJireki,
    },
    {
      JinbutsuBunya: 8,
      Jinbutsu: 392,
      Soshiki: 316,
      ShozokuKankei: 370,
      EikyoFactoid: 448,
      JinbutsuShutten: 393,
      KenkyuKonkyo: 15,
      KouhyouShisanFactoid: 516,
      JinbutsuJireki: 707,
    },
  );
  const jjoins = Object.fromEntries((jrb.queries as { name: string; n?: number }[]).filter((q) => q.name.startsWith('join:')).map((q) => [q.name, q.n]));
  assert.deepEqual(jjoins, {
    'join:bunya-parent': 3,
    'join:jinbutsu-bunya': 392,
    'join:shozoku-jinbutsu': 370,
    'join:shozoku-soshiki': 370,
    'join:factoid-from-jinbutsu': 448,
    'join:factoid-to-jinbutsu': 52,
    'join:shutten-jinbutsu': 393,
    'join:shisan-jinbutsu': 516,
    'join:jireki-jinbutsu': 707,
    'join:jireki-soshiki': 135,
  });
  assert.deepEqual(reg.pending, {});
  assert.match(check([...names, 'brand-new-domain']).join('\n'), /brand-new-domain is neither in Yataverse Ontology SQL nor listed as pending/);
  assert.match(check(names.filter((n) => n !== 'torihiki')).join('\n'), /torihiki is in the registry but apex has no/);
});

test('the drift check fails on a changed module, a broken readback and a registry/snapshot mismatch', () => {
  const reg = JSON.parse(fs.readFileSync(REGISTRY, 'utf8')) as Registry;
  const shas = Object.fromEntries(Object.entries(reg.modules).map(([n, m]) => [n, m.sha256]));
  assert.deepEqual(check(shas), []);
  assert.match(check({ ...shas, kansei: '0'.repeat(64) }).join('\n'), /apex domain module kansei changed/);
  const clone = () => JSON.parse(JSON.stringify(reg)) as Registry;
  const r1 = clone(); r1.modules.kansei.basisCid = 'bafyother';
  assert.match(check(undefined, { registry: r1 }).join('\n'), /kansei: registry and readback name different snapshots/);
  const r2 = clone(); r2.modules.kansei.counts.instances += 1;
  assert.match(check(undefined, { registry: r2 }).join('\n'), /kansei: registry count instances/);
  const broken = (rel: string) => { const t = fs.readFileSync(path.join(ROOT, rel), 'utf8'); return rel.includes('kansei') ? t.replace('"allMatch": true', '"allMatch": false') : t; };
  assert.match(check(undefined, { readback: broken }).join('\n'), /kansei: readback .* differs from the sha256/);
  assert.match(check(undefined, { readback: (rel) => (rel.includes('kansei') ? null : fs.readFileSync(path.join(ROOT, rel), 'utf8')) }).join('\n'), /kansei: readback .* is missing/);
  const r3 = clone(); delete r3.modules.koshoku.observedCanonical;
  assert.match(check(undefined, { registry: r3 }).join('\n'), /koshoku: observed rows are canonical in the sekai SQL epoch/);
  const r4 = clone(); r4.pending = { 'x-domain': '' };
  assert.match(check(undefined, { registry: r4 }).join('\n'), /x-domain: pending without a reason/);
  const canonical = JSON.parse(fs.readFileSync(path.join(ROOT, 'ontology/sekai/canonical.json'), 'utf8'));
  assert.match(check(undefined, { canonical: { ...canonical, history: [] } }).join('\n'), /sekai epoch .* is not in ontology\/sekai\/canonical.json/);
});

test('WORKER_SNAPSHOT_LIMITS keeps small snapshots raw and packs oversized RDF quads under 8 MiB fail-closed', async () => {
  const mod = parseModule(MOD);
  const small = buildDomainSnapshot(mod, PROV);
  assert.equal(small.packedRdf, undefined, 'small snapshots stay raw with identical CIDs');
  const { packed: _p, maxStoredAndExpandedBytes: _c, ...rawLimits } = WORKER_SNAPSHOT_LIMITS;
  assert.equal(buildOntologySnapshot({
    id: `kotoba-domain.${mod.name}`,
    includeDefaults: false,
    baseIri: 'urn:kd:',
    objectTypes: small.objectTypes,
    connectors: small.objectTypes.map((o) => ({ id: `kotoba-domain.${o.id}`, name: `kotoba ${o.id}`, objectType: o.id, status: 'implemented' })),
    facts: small.facts,
  }, { limits: rawLimits }).basisCid, small.basisCid);

  const bigLabel = 'q'.repeat(9000);
  const large = buildOntologySnapshot({
    id: 'packed-worker-rdf-test',
    includeDefaults: false,
    objectTypes: [{ id: 'Item', name: 'Item', key: ['id'], titleProperty: 'title', attributes: { title: 'string' } }],
    connectors: [{ id: 'packed.item', name: 'packed item', objectType: 'Item', status: 'implemented' }],
    facts: [{ id: 'item:1', connectorId: 'packed.item', title: 'alpha' }],
    quads: Array.from({ length: 1000 }, (_, i) => ({
      s: `urn:packed:${i}`,
      p: 'urn:packed:note',
      o: { '@value': bigLabel },
    })),
  }, { limits: WORKER_SNAPSHOT_LIMITS });
  assert.ok(large.packedRdf, 'raw quads over 8 MiB must pack into yataverse.ontology.quads.deflate/v1');
  assert.ok(large.packedRdf.size > WORKER_SNAPSHOT_LIMITS.maxBytes, 'unpacked quads exceed 8 MiB');
  assert.ok(large.carBytes.length < WORKER_SNAPSHOT_LIMITS.maxBytes, 'packed CAR fits well under 8 MiB');

  const verified = verifyOntologySnapshot(large.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: large.basisCid });
  const sqlRes = executeSql(verified, 'SELECT id, title FROM Item', { limits: { maxScanRows: 1000, maxResultRows: 100, maxOutputBytes: 65536 } });
  assert.deepEqual(sqlRes.rows, [{ id: 'item:1', title: 'alpha' }]);

  clearSnapshotCache();
  let denied = false;
  const storeCtx = {
    hasStore: true,
    storeScope: 'kotoba-domains-packed-rdf-test',
    readDenied: (cid: string) => (denied && cid === large.packedRdf!.contentCid ? [451, 'unavailable-for-legal-reasons'] : undefined),
    async readPublicBlock(cid: string) {
      const b = large.blocks.get(cid);
      return b ? { bytes: b } : { absent: true };
    },
  };
  const loaded = await loadSnapshotFromStore(large.basisCid, storeCtx, WORKER_SNAPSHOT_LIMITS);
  assert.equal(loaded.basisCid, large.basisCid);
  assert.deepEqual(executeSql(loaded, 'SELECT id, title FROM Item', { limits: { maxScanRows: 1000, maxResultRows: 100, maxOutputBytes: 65536 } }).rows, [{ id: 'item:1', title: 'alpha' }]);
  denied = true;
  await assert.rejects(loadSnapshotFromStore(large.basisCid, storeCtx, WORKER_SNAPSHOT_LIMITS), (e: any) => e.status === 451);
  clearSnapshotCache();
});

test('AWAI-5112 jinbutsu-chishiki Wave 3 sharded manifest passes integrity and guardrail checks', () => {
  assert.deepEqual(checkWave3Shards(), []);
  const m = JSON.parse(fs.readFileSync(SHARDS_MANIFEST_PATH, 'utf8')) as ShardedWave3Manifest;
  assert.equal(m.source.commit, '2fafc7a36c7678ec00d03411e22cae0c61ee5825');
  assert.equal(m.shards.length, 12);
  assert.equal(m.aggregate.shardCount, 13);
  assert.equal(m.aggregate.totalInstances, 11854);
  assert.deepEqual(m.aggregate.classTotals, {
    JinbutsuBunya: 8,
    Jinbutsu: 2174,
    Soshiki: 1055,
    ShozokuKankei: 1265,
    EikyoFactoid: 451,
    JinbutsuShutten: 2175,
    KenkyuKonkyo: 15,
    KouhyouShisanFactoid: 2311,
    JinbutsuJireki: 2400,
  });
  assert.deepEqual(m.aggregate.wealthBands, {
    '100m-615m-usd': 286,
    '30m-100m-usd': 56,
    '615m-1b-usd': 53,
    'other-disclosed': 877,
    'over-1b-usd': 1039,
  });
  assert.equal(m.aggregate.distinctWealthPeopleCount, 2115);
  assert.equal(m.aggregate.multiPointWealthHoldersCount, 118);
  assert.equal(m.aggregate.anomalous0018Or0024Count, 0);
  assert.equal(m.aggregate.anomalousSub1000ShisanCount, 0);
  assert.equal(m.aggregate.anomalousSub1000JirekiCount, 0);
  assert.equal(m.aggregate.forbiddenPropertyCount, 0);
  assert.equal(m.guards.r2Used, false);
  assert.equal(m.guards.storageBackend, 'backblaze-b2');
  assert.equal(m.guards.piiExcluded, true);
  assert.equal(m.guards.fullTextBytesHeld, 0);
});
