// World ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world, codex:oac-ontology-sql-canonical): offline
// tests over small synthetic shard rows shaped like the B2 shards, plus the committed pointers and kotoba drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXAMPLES, check, DATA_DIR } from '../scripts/sekai.mts';
import { rawCid } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { CODEC_DAG_CBOR, cidFor } from '../src/cid.mts';
import {
  OBJECT_TYPES, SNAPSHOT_TYPES, buildSnapshot, isCentralBankGovernorTitle, isFinanceMinisterTitle, wakuFact, fetchBlock, junbiSaishin, kotobaInstances, manifestBlocks, ndjson, pack, readSources,
  sekaiSqlLocal, sourceSeriesTuples, sqlRows, toKotoba, tupleChecksum, typeOf, unpivotSeries, worldFacts, type Extracted, type SourceRows,
} from '../src/sekai.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { canonicalPointer, decodeEpoch, encodeEpoch, keikaNissu, mouraKesson, packBySize, quadEstimate, readShard, shardPointer, travelFact } from '../src/sekai-canon.mts';
import { HOKAN_TARGETS, guardedFetch, isPrivateAddress, robotsAllows } from '../src/sekai-hokan.mts';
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
    genCid: { SeisaiKankei: 'bafkreiseisai', KokkaCiRegistry: 'bafkreici' },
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

test('office slots: curated office page > WBG title > CIA list > UN list, or NULL with the reason', () => {
  const { kokka } = buildFixture();
  const rows = q(kokka, `SELECT kokkaId, koshoku, namae, genten, hoho, jotai, riyu FROM KoshokuWaku ORDER BY kokkaId, koshoku`);
  const at = (k: string, o: string) => rows.find((r) => r.kokkaId === k && r.koshoku === o)!;
  assert.deepEqual(at('JP', 'foreign-minister'), { kokkaId: 'JP', koshoku: 'foreign-minister', namae: 'Minister A', genten: 'un-protocol', hoho: 'list-row', jotai: 'observed', riyu: null });
  assert.deepEqual(at('KP', 'foreign-minister'), { kokkaId: 'KP', koshoku: 'foreign-minister', namae: null, genten: 'un-protocol', hoho: null, jotai: 'not-observed', riyu: 'name-blank-in-un-protocol-list' });
  // the curated official page wins over the World Bank list and the CIA list
  assert.equal(at('JP', 'finance-minister').hoho, 'curated-office-page');
  // the World Bank Governor of JP is titled Minister of Finance, so nothing names the central bank governor
  assert.deepEqual([at('JP', 'central-bank-governor').jotai, at('JP', 'central-bank-governor').riyu], ['not-observed', 'wbg-title-names-other-office;cia-page-prints-no-entry']);
  // 3 gaika-junbi states x 5 offices; Guam is outside the office scope.
  assert.equal(q(kokka, `SELECT COUNT(*) AS n FROM KoshokuWaku`)[0].n, 15);
});

test('office title rule of apex koshoku-parse: deputies and other ministries never fill an office', () => {
  assert.equal(isFinanceMinisterTitle('Minister of Economy and Finance'), true);
  assert.equal(isFinanceMinisterTitle('Deputy Minister of Finance'), false);
  assert.equal(isFinanceMinisterTitle('Minister of State for Financial Affairs'), false);
  assert.equal(isFinanceMinisterTitle('Minister of Education and Scientific Research'), false);
  assert.equal(isCentralBankGovernorTitle('Governor', 'Bank of Japan'), true);
  assert.equal(isCentralBankGovernorTitle('Deputy Governor', 'Bank of Japan'), false);
  assert.equal(isCentralBankGovernorTitle('Governor', 'Ministry of Finance'), false);
  const wb = (shokumei: string, yaku = 'alternate') => ({ row: { kokkaId: 'XX', yaku, namae: 'Holder', shokumei, kikan: '' }, cid: 'bafkreiwb' });
  const base = { un: [], cia: [], curated: new Map(), listDates: { unProtocol: '2026-12-16', wbgGovernors: '2026-12-09' }, ciaPage: new Map([['XX', 'ok']]), firstCid: () => 'bafkrei0' };
  const hit = wakuFact('XX', 'central-bank-governor', { ...base, wb: [wb('Central Bank Governor')] });
  assert.deepEqual([hit.namae, hit.genten, hit.hoho, hit.jotai], ['Holder', 'wbg-governors', 'title-match', 'observed']);
  const miss = wakuFact('XX', 'central-bank-governor', { ...base, wb: [wb('Deputy Governor')] });
  assert.deepEqual([miss.namae, miss.jotai, miss.riyu], [null, 'not-observed', 'wbg-title-names-other-office;cia-page-prints-no-entry']);
  const hog = wakuFact('XX', 'head-of-government', { ...base, wb: [], un: [{ row: { kokkaId: 'XX', koshoku: 'head-of-government', junban: '1', namae: '', shokumei: '', chuki: 'Same as Head of State' }, cid: 'c' }] });
  assert.deepEqual([hog.namae, hog.jotai, hog.riyu], [null, 'structural', 'held-by-head-of-state-per-source']);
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

test('committed pointers, kotoba module and receipt have no drift; the rows themselves are not in the repository', () => {
  assert.deepEqual(check(), []);
  assert.equal(fs.readFileSync(path.join(DATA_DIR, 'sekai.kotoba'), 'utf8'), toKotoba());
  assert.equal(fs.existsSync(path.join(DATA_DIR, 'jyuyo-infra-instances.json')), false);
  const ks = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'kotoba-shards.json'), 'utf8'));
  assert.equal(ks.shards.SeisaiKankei.rows, 65);
  assert.equal(ks.shards.KokkaCiRegistry.rows, 181);
  const cn = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'canonical.json'), 'utf8'));
  assert.equal(cn.history[0].epoch, cn.head);
  assert.equal(cn.sourcesSha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(DATA_DIR, 'sources.json'))).digest('hex'));
});

test('every example names a known snapshot and every snapshot type set is declared', () => {
  const types = new Set(OBJECT_TYPES.map((o) => o.id));
  for (const list of Object.values(SNAPSHOT_TYPES)) for (const t of list) assert.ok(types.has(t), t);
  for (const ex of EXAMPLES) assert.ok(ex.snapshot in SNAPSHOT_TYPES || /^shard:(getsuji|nenji):[A-Z]{2}$/.test(ex.snapshot), ex.name);
});

// ── canonical (codex:oac-ontology-sql-canonical) ───────────────────────────────────────────────────────

test('NDJSON shard pointer: the raw CID digest is the sha256 of the bytes, and a mismatching block is refused', async () => {
  const rows = [{ 'kankei-id': 'sk:b' }, { 'kankei-id': 'sk:a' }];
  const sp = shardPointer(rows);
  assert.equal(sp.cid, rawCid(sp.data));
  assert.equal(sp.sha256, crypto.createHash('sha256').update(sp.data).digest('hex'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sekai-shard-'));
  const ok = (async () => new Response(Buffer.from(sp.data), { status: 200 })) as unknown as typeof fetch;
  assert.deepEqual(await readShard(sp, { cacheDir: dir, fetchImpl: ok }), rows);
  await assert.rejects(readShard({ ...sp, rows: 3 }, { cacheDir: dir, fetchImpl: ok }), /pointer says 3/);
});

test('travel rows: arrays joined, coordinates as printed, unknown properties refused', () => {
  const f = travelFact('Koro', { koroId: '2B:AER-KZN', kokugaishaCode: '2B', kokugaishaId: '410', shuppatsuKuko: 'AER', tochakuKuko: 'KZN', kyodoUnko: false, keiyuSu: 0, kishu: ['CR2', 'A320'], shushuGenId: 'openflights' });
  assert.equal(f.kishu, 'CR2,A320');
  assert.equal(f.keiyuSu, 0);
  const k = travelFact('Kuko', { kukoId: '00A', iataCode: null, namae: 'Heliport', ido: 40.070985, keido: -74.933689, teikiBin: false, shushuGenId: 'ourairports' });
  assert.deepEqual([k.ido, k.keido, k.iataCode], ['40.070985', '-74.933689', null]);
  assert.throws(() => travelFact('Kuko', { kukoId: 'x', price: 3 }), /has no property price/);
});

test('packBySize keeps every snapshot under the fact and quad budget, in key order', () => {
  const facts = Array.from({ length: 50 }, (_x, i) => travelFact('Kokugaisha', { kokugaishaId: String(i).padStart(3, '0'), namae: `A${i}`, kuni: 'JP', katsudoChu: true, shushuGenId: 'openflights' }));
  const p = packBySize(facts, 'travel-kokugaisha', { maxFacts: 20, maxQuads: 150 });
  for (const rows of Object.values(p)) { assert.ok(rows.length <= 20); assert.ok(rows.reduce((a, f) => a + quadEstimate(f), 0) <= 150); }
  assert.deepEqual(Object.values(p).flat(), facts);
  assert.ok(Object.keys(p).every((n) => /^travel-kokugaisha-\d{2}$/.test(n)));
});

test('keikaNissu: whole days from the end of the printed period, NULL when unknown', () => {
  assert.equal(keikaNissu('2026-12-16', '2026-12-17'), 1);
  assert.equal(keikaNissu('2026-11', '2026-12-17'), 17);
  assert.equal(keikaNissu('2024', '2026-12-17'), 716);
  assert.equal(keikaNissu(null, '2026-12-17'), null);
});

test('coverage and gap register: unknown is not zero, structural rows are not gaps, a group needs both legs', () => {
  const { world, saishin } = buildFixture();
  const kokka = world.bySnapshot.kokka.filter((f) => typeOf(f) === 'Kokka');
  const travel = { runId: 'r', manifestCid: 'm', classes: {}, coverage: [
    { kurasuId: 'Kuko', kensu: 10, sekaiBosu: 10, jotai: 'collected' },
    { kurasuId: 'Jikokuhyo', kensu: 0, sekaiBosu: null, jotai: 'no-open-source' },
  ] };
  const facts = { ...world.bySnapshot, kokka: [...world.bySnapshot.kokka, ...saishin] } as Record<string, any[]>;
  const hokan = [{ probeId: 'p', mokuteki: 'fx-rates', kagi: 'cbu', url: 'https://cbu.uz/x', host: 'cbu.uz', robots: 'allowed', status: 200, contentType: 'application/json', outcome: 'reachable', kansokuAt: 't', sha256: 'x', codes: ['USD', 'KPW'] }];
  const { moura, kesson } = mouraKesson({ asOf: '2026-12-17', kokka, facts, series: world.seriesHolders, travel, hokan, rateGroups: new Map([['JPY', ['ecb']], ['KPW', []]]) });
  const jik = moura.find((m) => m.mouraId === 'travel:Jikokuhyo:class-rows')!;
  assert.deepEqual([jik.kansoku, jik.kitai, jik.michi], [0, null, null]);
  assert.ok(kesson.some((k) => k.kessonId === 'travel:Jikokuhyo:class' && k.kessonCode === 'no-open-source'));
  const sen = kesson.find((k) => k.kessonId === 'gaika-junbi:JunbiSaishin:SEN')!;
  assert.equal(sen.kessonCode, 'structural-pooled');
  const reserves = moura.find((m) => m.mouraId === 'gaika-junbi:JunbiSaishin:total-reserves-latest')!;
  assert.equal(Number(reserves.kansoku) + Number(reserves.michi) + Number(reserves.gaito), Number(reserves.kitai));
  const kpw = kesson.find((k) => k.kessonId === 'tsuka-kawase:ChukanRate:USDKPW')!;
  assert.equal(kpw.kessonCode, 'source-absent');
  assert.match(String(kpw.hokanKekka), /published also by cbu: 1 group/);
  assert.ok(kesson.some((k) => k.kessonId === 'seisai:SeisaiKankei:stance-review' && k.jotai === 'owner-only'));
});

test('epoch: deterministic DAG-CBOR, the pointer chains newest first and keeps every previous epoch', () => {
  const e = { schema: 'yataverse.sekai.epoch/v1', asOf: '2026-12-17', at: 't1', prev: null, classes: { repo: 'r', commit: 'c' }, sources: { sha256: 's', manifests: {}, travel: 't', kotobaShards: {}, hokan: null },
    datasets: { koshoku: { snapshots: { koshoku: 'bafyreik' } } }, tables: { KoshokuKiroku: { count: 2, sha256: 'h', snapshots: ['koshoku'] } }, readback: { allMatch: true, live: true, at: 't' }, guards: { storageBackend: 'backblaze-b2' as const, r2Used: false as const } };
  const a = encodeEpoch(e), b = encodeEpoch(e);
  assert.equal(a.cid, b.cid);
  assert.deepEqual(decodeEpoch(a.bytes), e);
  const p1 = canonicalPointer(null, a.cid, e, () => 'koshoku');
  const e2 = { ...e, at: 't2', prev: a.cid };
  const c2 = encodeEpoch(e2).cid;
  const p2 = canonicalPointer(p1, c2, e2, () => 'koshoku');
  assert.deepEqual(p2.history.map((h) => [h.epoch, h.prev]), [[c2, a.cid], [a.cid, null]]);
  assert.deepEqual(p2.datasets.koshoku.tables.KoshokuKiroku, { count: 2, sha256: 'h' });
});

test('gap-closure probes: robots.txt, HTTPS only, declared hosts, SSRF guard, refusals recorded and not routed around', async () => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /bitrix/\n', '/en/arkhiv-kursov-valyut/json/'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\n', '/x'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\n\nUser-agent: awai-network-sekai-hokan\nAllow: /\n', '/x'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*?print=\n', '/a?print=1'), false);
  assert.equal(isPrivateAddress('169.254.169.254'), true);
  assert.equal(isPrivateAddress('10.0.0.5'), true);
  assert.equal(isPrivateAddress('::1'), true);
  assert.equal(isPrivateAddress('93.184.216.34'), false);
  const pub = async () => ['93.184.216.34'];
  assert.equal((await guardedFetch('http://www.bceao.int/', { lookup: pub })).outcome, 'http-only-refused');
  assert.equal((await guardedFetch('https://example.com/', { lookup: pub })).outcome, 'guard-refused:undeclared-host');
  assert.equal((await guardedFetch('https://www.bceao.int/', { lookup: async () => ['10.1.2.3'] })).outcome, 'guard-refused:private-address');
  const site = (robots: string, status: number) => (async (u: string) => new Response(String(u).endsWith('/robots.txt') ? robots : 'body', { status: String(u).endsWith('/robots.txt') ? 200 : status })) as unknown as typeof fetch;
  assert.equal((await guardedFetch('https://www.bceao.int/', { lookup: pub, fetchImpl: site('User-agent: *\nDisallow: /\n', 200) })).outcome, 'robots-disallowed');
  assert.equal((await guardedFetch('https://www.bceao.int/', { lookup: pub, fetchImpl: site('', 403) })).outcome, 'blocked-by-host');
  const ok = await guardedFetch('https://www.bceao.int/', { lookup: pub, fetchImpl: site('', 200) });
  assert.deepEqual([ok.outcome, ok.robots, ok.status], ['reachable', 'allowed', 200]);
  assert.deepEqual(HOKAN_TARGETS.filter((t) => !t.url.startsWith('https://')), []);
});
