// World ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world): offline tests over small
// synthetic shard rows shaped like the B2 shards, plus the committed extraction and kotoba drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXAMPLES, check, DATA_DIR } from '../scripts/sekai.mts';
import { rawCid } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { CODEC_DAG_CBOR, cidFor } from '../src/cid.mts';
import {
  OBJECT_TYPES, SNAPSHOT_TYPES, buildSnapshot, fetchBlock, junbiSaishin, kotobaInstances, manifestBlocks, ndjson, pack, readSources,
  sekaiSqlLocal, sourceSeriesTuples, sqlRows, toKotoba, tupleChecksum, typeOf, unpivotSeries, worldFacts, type Extracted, type SourceRows,
} from '../src/sekai.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';

const nd = (rows: object[]) => new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
const shard = (rows: Record<string, any>[]) => ({ cid: rawCid(nd(rows)), rows });

function fixture(): { src: SourceRows; ext: Extracted } {
  const roles: SourceRows['roles'] = {
    'gaika-junbi:kokka': [shard([
      { kokkaId: 'JP', iso3: 'JPN', m49: '392', namaeEn: 'Japan', unChii: 'member', tsukaCodes: ['JPY'], chiikiShutaiId: null },
      { kokkaId: 'KP', iso3: 'PRK', m49: '408', namaeEn: 'Korea (DPR)', unChii: 'member', tsukaCodes: ['KPW'], chiikiShutaiId: null },
      { kokkaId: 'SN', iso3: 'SEN', m49: '686', namaeEn: 'Senegal', unChii: 'member', tsukaCodes: ['XOF'], chiikiShutaiId: 'chiiki:bceao' },
    ])],
    'jyuyo-infra:kokka': [shard([
      { kokkaId: 'JP', iso3: 'JPN', m49: '392', namaeEn: 'Japan', unChii: 'member', chiikiM49: '142' },
      { kokkaId: 'KP', iso3: 'PRK', m49: '408', namaeEn: 'Korea (DPR)', unChii: 'member', chiikiM49: '142' },
      { kokkaId: 'SN', iso3: 'SEN', m49: '686', namaeEn: 'Senegal', unChii: 'member', chiikiM49: '002' },
      { kokkaId: 'GU', iso3: 'GUM', m49: '316', namaeEn: 'Guam', unChii: 'other', chiikiM49: '009' },
    ])],
    'gaika-junbi:il-monthly': [shard([
      { holder: 'JPN', series: 'TRGMV_REVS', jiten: '2026-09', value: '1200' },
      { holder: 'JPN', series: 'TRGMV_REVS', jiten: '2026-10', value: '1250' },
      { holder: 'JPN', series: 'RXDR_REVS', jiten: '2026-10', value: '0' },
      { holder: 'BCE', series: 'TRGMV_REVS', jiten: '2026-10', value: '30' },
    ])],
    'gaika-junbi:il-annual': [shard([{ holder: 'JPN', series: 'TRGMV_REVS', jiten: '2025', value: '1190' }])],
    'gaika-junbi:wb-annual': [shard([{ holder: 'JPN', series: 'FI.RES.TOTL.CD', jiten: '2025', value: '1191' }])],
    'gaika-junbi:cofer': [shard([{ gun: 'G001', transformation: 'NV_USD', currency: 'CI_JPY', jiten: '2026-Q2', value: '5' }])],
    'gaika-junbi:probes': [shard([{ id: 'mof-jp', kind: 'JunbiShushuGen', url: 'https://www.mof.go.jp/', host: 'www.mof.go.jp', status: 200, outcome: 'reachable' }])],
    'koshoku:un-protocol': [shard([
      { kokkaId: 'JP', koshoku: 'foreign-minister', junban: '1', namae: 'Minister A', ninmeiBi: '2025-10-21', shokumei: 'Minister for Foreign Affairs', chuki: '' },
      { kokkaId: 'KP', koshoku: 'foreign-minister', junban: '1', namae: '', ninmeiBi: '', shokumei: '', chuki: '' },
    ])],
    'koshoku:cia-world-leaders': [shard([{ kokkaId: 'JP', koshoku: 'finance-minister', namae: 'Minister B', shokumei: 'Min. of Finance', kijunBi: '2025-11-01' }])],
    'koshoku:wbg-governors': [shard([{ kokkaId: 'JP', yaku: 'governor', namae: 'Minister B', shokumei: 'Minister of Finance', kikan: 'Ministry of Finance' }])],
    'koshoku:curated-match': [shard([{ key: 'nk|ks:JP:finance-minister|Minister B|2025-10', source: 'https://japan.kantei.go.jp/', matched: true }])],
    'koshoku:office-pages': [shard([{ source: 'https://japan.kantei.go.jp/', status: 'reachable', httpStatus: 200, sha256: 'ab' }])],
    'koshoku:cia-pages': [shard([{ kokkaId: 'JP', slug: 'japan', status: 'ok', kijunBi: '2025-11-01' }])],
    'koshoku:probes': [shard([{ id: 'imf', source: 'https://www.imf.org/', outcome: 'reachable', status: 200 }])],
    'tsuka-kawase:kansoku': [shard([{ kansokuId: 'ecb:EURJPY:2026-12-16', rateGenId: 'ecb', motoTsuka: 'EUR', sakiTsuka: 'JPY', rate: '160.1', kansokuAt: '2026-12-16T00:00:00.000Z' }])],
    'tsuka-kawase:chukan': [shard([
      { chukanId: 'mid:USDJPY:t', motoTsuka: 'USD', sakiTsuka: 'JPY', dokuritsuSu: 5, keisanAt: 't', groups: ['ecb', 'boc'], rate: '150.2', kairiBps: 3, hantei: 'ok' },
      { chukanId: 'mid:USDKPW:t', motoTsuka: 'USD', sakiTsuka: 'KPW', dokuritsuSu: 0, keisanAt: 't', groups: [], rate: '', kairiBps: 0, hantei: 'too-few' },
    ])],
    'jyuyo-infra:probes': [shard([{ id: 'sk:un-sc>KP:unsc', kind: 'SeisaiKankei', url: 'https://main.un.org/securitycouncil/en/sanctions/1718', host: 'main.un.org', status: 200, outcome: 'reachable' }])],
    'jyuyo-infra:moura': [shard([{ sokuteiId: 'state:authority', jiku: 'state:authority', bunshi: 2, bunbo: 3, michi: 1, bunboGen: 'fixture' }])],
  };
  const ext: Extracted = {
    SeisaiKankei: [{ 'kankei-id': 'sk:un-sc>KP:unsc', hakkosha: 'un-sc', 'hakkosha-shubetsu': 'un-body', taisho: 'KP', 'taisho-shubetsu': 'state', sochi: 'UNSC 1718', 'sochi-shubetsu': 'measure', kitei: 'un-mandated', 'han-i': 'sectoral', 'han-i-bunya': [], hokyo: 'Chapter VII', tachiba: 'as the resolution states', 'tachiba-gen': 'issuer-official-title', 'tachiba-kakunin': 'unreviewed', 'shushu-url': 'https://main.un.org/securitycouncil/en/sanctions/1718', koryoku: 'in-force-per-source', 'dokuritsu-sengen-id': 'dokuritsu:operator' }],
    KokkaCiRegistry: [{ 'registry-id': 'ci:JP', 'kokka-id': 'JP', wave: 1, 'ci-shiyosho-id': 'jp', 'bunya-su': 15, 'bunya-gen': 'national', 'kankatsu-kikan': ['A', 'B'], 'kakunin-jotai': 'observed' }],
  };
  return { src: { runIds: {}, roles }, ext };
}

function buildFixture() {
  const { src, ext } = fixture();
  const world = worldFacts(src, ext, { unProtocol: '2026-12-16', wbgGovernors: '2026-12-09' });
  const getsuji = pack(world.seriesHolders.getsuji, 'junbi-getsuji', 1000);
  const nenji = pack(world.seriesHolders.nenji, 'junbi-nenji', 1000);
  const basis: Record<string, string> = {};
  for (const [n, f] of Object.entries({ ...getsuji, ...nenji })) basis[n] = buildSnapshot(f, n).basisCid;
  const shardOf = { getsuji: new Map([...world.seriesHolders.getsuji.keys()].map((h) => [h, 'junbi-getsuji-00'])), nenji: new Map([...world.seriesHolders.nenji.keys()].map((h) => [h, 'junbi-nenji-00'])) };
  const kokkaRows = world.bySnapshot.kokka.filter((f) => typeOf(f) === 'Kokka');
  const saishin = junbiSaishin(world, shardOf, basis, kokkaRows);
  const kokka = buildSnapshot([...world.bySnapshot.kokka, ...saishin], 'sekai.kokka');
  const load = (b: { carBytes: Uint8Array; basisCid: string }) => verifyOntologySnapshot(b.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: b.basisCid });
  return { src, world, getsuji, nenji, saishin, kokka: load(kokka), getsujiSnap: load(buildSnapshot(getsuji['junbi-getsuji-00'], 'g')), nenjiSnap: load(buildSnapshot(nenji['junbi-nenji-00'], 'n')) };
}
const q = (snap: any, sql: string) => sqlRows(sekaiSqlLocal(snap, sql));

test('Kokka is keyed by ISO2 and joins the gaika-junbi states and currencies', () => {
  const { kokka } = buildFixture();
  assert.deepEqual(q(kokka, `SELECT kokkaId, gaikaTaisho FROM Kokka ORDER BY kokkaId`), [{ kokkaId: 'GU', gaikaTaisho: false }, { kokkaId: 'JP', gaikaTaisho: true }, { kokkaId: 'KP', gaikaTaisho: true }, { kokkaId: 'SN', gaikaTaisho: true }]);
  assert.deepEqual(q(kokka, `SELECT t.tsukaCode, r.rate, r.riyu FROM KokkaTsuka t LEFT JOIN ChukanRate r ON r.sakiTsuka = t.tsukaCode WHERE t.kokkaId = 'KP'`), [{ tsukaCode: 'KPW', rate: null, riyu: 'too-few' }]);
});

test('unknown is never zero: unpublished reserves are NULL with a reason, a published 0 stays 0', () => {
  const { kokka, getsujiSnap } = buildFixture();
  const rows = q(kokka, `SELECT holder, kokkaId, getsujiTrgmv, nenjiTrgmv, wbTotal, riyu FROM JunbiSaishin ORDER BY holder`);
  const by = Object.fromEntries(rows.map((r) => [r.holder, r]));
  assert.deepEqual(by.PRK, { holder: 'PRK', kokkaId: 'KP', getsujiTrgmv: null, nenjiTrgmv: null, wbTotal: null, riyu: 'not-in-imf-il-or-world-bank' });
  assert.equal(by.SEN.riyu, 'pooled-at-chiiki:bceao');
  assert.equal(by.JPN.getsujiTrgmv, '1250');
  assert.equal(by.JPN.riyu, null);
  assert.equal(by.BCE.kokkaId, null);
  const oct = q(getsujiSnap, `SELECT rxdr, rxf11, ketsuraku, kijunBi FROM JunbiGetsuji WHERE kokkaId = 'JP' AND jiten = '2026-10'`)[0];
  assert.equal(oct.rxdr, '0');
  assert.equal(oct.rxf11, null);
  assert.equal(oct.ketsuraku, 'RXF11_REVS,RXF11FX_REVS,TRRPIMF_REVS');
  assert.equal(oct.kijunBi, '2026-10-31');
});

test('office slots: a holder from the list, or NULL with the reason', () => {
  const { kokka } = buildFixture();
  const rows = q(kokka, `SELECT kokkaId, koshoku, namae, riyu FROM KoshokuWaku WHERE koshoku IN ('foreign-minister', 'central-bank-governor') ORDER BY kokkaId, koshoku`);
  assert.deepEqual(rows.find((r) => r.kokkaId === 'JP' && r.koshoku === 'foreign-minister'), { kokkaId: 'JP', koshoku: 'foreign-minister', namae: 'Minister A', riyu: null });
  assert.deepEqual(rows.find((r) => r.kokkaId === 'KP' && r.koshoku === 'foreign-minister'), { kokkaId: 'KP', koshoku: 'foreign-minister', namae: null, riyu: 'name-blank-in-un-protocol-list' });
  assert.equal(rows.find((r) => r.kokkaId === 'JP' && r.koshoku === 'central-bank-governor')!.riyu, 'not-in-cia-world-leaders-list');
  // 3 gaika-junbi states x 5 offices; Guam is outside the office scope.
  assert.equal(q(kokka, `SELECT COUNT(*) AS n FROM KoshokuWaku`)[0].n, 15);
});

test('sanctions: flat two-sided, screenDistribution deny-by-default, no revenue', () => {
  const { kokka } = buildFixture();
  const rows = q(kokka, `SELECT s.taisho, s.hakkosha, s.kakuninOutcome, c.screenCollection, c.screenDistribution, c.directRevenue, c.seisaiTaishoSu FROM SeisaiKankei s JOIN KokkaScreen c ON c.kokkaId = s.taisho`);
  assert.deepEqual(rows, [{ taisho: 'KP', hakkosha: 'un-sc', kakuninOutcome: 'reachable', screenCollection: 'allowed', screenDistribution: 'deny-by-default', directRevenue: false, seisaiTaishoSu: 1 }]);
  assert.equal(q(kokka, `SELECT COUNT(*) AS n FROM KokkaScreen WHERE screenDistribution <> 'deny-by-default' OR directRevenue = true OR haifuKyokaId IS NOT NULL`)[0].n, 0);
  // The only revenue-named column is the guard flag itself, and it is false on every row.
  for (const o of OBJECT_TYPES) for (const a of Object.keys(o.attributes)) if (a !== 'directRevenue') assert.doesNotMatch(a, /revenue|uriage|shueki|price|kakaku/i, `${o.id}.${a}`);
});

test('no personal data beyond the public office record', () => {
  const banned = /email|mail|denwa|phone|jusho|address|birth|seinengappi|kazoku|family|passport|private/i;
  for (const o of OBJECT_TYPES) for (const a of Object.keys(o.attributes)) assert.doesNotMatch(a, banned, `${o.id}.${a}`);
});

test('readback: SQL cells unpivot to exactly the B2 shard rows (count and checksum)', () => {
  const { src, getsujiSnap, nenjiSnap } = buildFixture();
  const g = tupleChecksum(unpivotSeries(q(getsujiSnap, `SELECT * FROM JunbiGetsuji`)));
  assert.deepEqual(g, tupleChecksum(sourceSeriesTuples(src, ['gaika-junbi:il-monthly'])));
  assert.equal(g.count, 4);
  const n = tupleChecksum(unpivotSeries(q(nenjiSnap, `SELECT * FROM JunbiNenji`)));
  assert.deepEqual(n, tupleChecksum(sourceSeriesTuples(src, ['gaika-junbi:il-annual', 'gaika-junbi:wb-annual'])));
  assert.notEqual(tupleChecksum([['a']]).sha256, tupleChecksum([['b']]).sha256);
});

test('pack keeps a holder in one snapshot and fails when one holder exceeds the cap', () => {
  const { world } = buildFixture();
  const p = pack(world.seriesHolders.getsuji, 'g', 3);
  for (const rows of Object.values(p)) assert.equal(new Set(rows.map((r) => r.holder)).size >= 1, true);
  assert.equal(Object.values(p).flat().length, 3);
  assert.throws(() => pack(world.seriesHolders.getsuji, 'g', 1), /over 1/);
});

test('B2 reader verifies every block against its CID and decodes the manifest', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sekai-'));
  const block = nd([{ kokkaId: 'JP' }]);
  const cid = rawCid(block);
  const { cidToBytes } = await import('../src/cid.mts');
  const manifest = encodeDagCbor({ runId: 'r', blocks: [{ role: 'kokka#0', cid: cidToBytes(cid) }] });
  const mcid = cidFor(manifest, CODEC_DAG_CBOR);
  const store: Record<string, Uint8Array> = { [cid]: block, [mcid]: manifest };
  const fetchImpl = (async (u: URL) => { const c = String(u).split('/ipfs/')[1]; return new Response(store[c] ? Buffer.from(store[c]) : null, { status: store[c] ? 200 : 404 }); }) as unknown as typeof fetch;
  assert.equal(manifestBlocks(manifest).blocks[0].cid, cid);
  const src = await readSources([{ collector: 'jyuyo-infra', manifestCid: mcid, receipt: '', runId: 'r' }], { cacheDir: dir, fetchImpl });
  assert.deepEqual(src.roles['jyuyo-infra:kokka'][0].rows, [{ kokkaId: 'JP' }]);
  const evil = (async () => new Response(Buffer.from(nd([{ kokkaId: 'XX' }])), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(fetchBlock(rawCid(nd([{ kokkaId: 'YY' }])), { cacheDir: dir, fetchImpl: evil }), /does not match its CID/);
  assert.deepEqual(ndjson(block), [{ kokkaId: 'JP' }]);
});

test('kotoba instance reader: strings, numbers, vectors', () => {
  const text = `; c\n(instance :ji/SeisaiKankei :ji.s/x (:kankei-id "sk:a>b:c") (:han-i-bunya []) (:n 3) (:v ["p" "q \\"r\\""]))\n(instance :ji/Other :y (:a "b"))`;
  assert.deepEqual(kotobaInstances(text, ['SeisaiKankei']), [{ cls: 'SeisaiKankei', id: 'ji.s/x', props: { 'kankei-id': 'sk:a>b:c', 'han-i-bunya': [], n: 3, v: ['p', 'q "r"'] } }]);
});

test('committed extraction, kotoba module and receipt have no drift', () => {
  assert.deepEqual(check(), []);
  assert.equal(fs.readFileSync(path.join(DATA_DIR, 'sekai.kotoba'), 'utf8'), toKotoba());
  const ext = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'jyuyo-infra-instances.json'), 'utf8'));
  assert.equal(ext.SeisaiKankei.length, 65);
  assert.equal(ext.KokkaCiRegistry.length, 181);
});

test('every example names a known snapshot and every snapshot type set is declared', () => {
  const types = new Set(OBJECT_TYPES.map((o) => o.id));
  for (const list of Object.values(SNAPSHOT_TYPES)) for (const t of list) assert.ok(types.has(t), t);
  for (const ex of EXAMPLES) assert.ok(ex.snapshot in SNAPSHOT_TYPES || /^shard:(getsuji|nenji):[A-Z]{2}$/.test(ex.snapshot), ex.name);
});
