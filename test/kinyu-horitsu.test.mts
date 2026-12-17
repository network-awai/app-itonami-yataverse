// 金融・法律 ontology (codex:kinyu-horitsu-ontology-sql): parsers, payoff math against issuers' published examples,
// the deterministic checker, provenance validation, Kotoba OaC parity and an end-to-end build + SQL over the shards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEgovLaw, excerpt, joKey } from '../src/kinyu-horei.mts';
import { parseMetiText, warekiToIso, nameKey } from '../src/kinyu-registry.mts';
import {
  CONTRACT_TEMPLATE, KinyuStore, MENSEKI, buildShard, checkClause, checkContract, datasetSql, fact, ganriKintoGaku, kotobaModule,
  openDataset, payoff, risokuSeigen, shardFacts, toFraction, validateFacts, quadEstimate, SHARD_BUDGET, type Manifest,
} from '../src/kinyu-horitsu.mts';
import { buildDataset, coverage } from '../src/kinyu-dataset.mts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const base = { sourceUrl: 'https://laws.e-gov.go.jp/law/x', retrievedAt: '2026-12-17T00:00:00Z', han: 't' };

test('e-Gov law tree -> articles with 枝番, 項 and 号', () => {
  const tree = { tag: 'Law', children: [{ tag: 'LawBody', children: [{ tag: 'MainProvision', children: [{ tag: 'Chapter', children: [
    { tag: 'ChapterTitle', children: ['第一章　総則'] },
    { tag: 'Article', attr: { Num: '30_2_4' }, children: [
      { tag: 'ArticleCaption', children: ['（契約の解除等の制限）'] }, { tag: 'ArticleTitle', children: ['第三十条の二の四'] },
      { tag: 'Paragraph', attr: { Num: '1' }, children: [{ tag: 'ParagraphSentence', children: [{ tag: 'Sentence', children: ['二十日以上の相当な期間を定めて催告し'] }] },
        { tag: 'Item', attr: { Num: '1' }, children: [{ tag: 'ItemSentence', children: [{ tag: 'Sentence', children: ['第一号'] }] }] }] },
      { tag: 'Paragraph', attr: { Num: '2' }, children: [{ tag: 'ParagraphSentence', children: [{ tag: 'Sentence', children: ['前項の規定に反する特約は、無効とする。'] }] }] },
    ] },
  ] }] }, { tag: 'SupplProvision', children: [{ tag: 'Article', attr: { Num: '1' }, children: [] }] }] }] };
  const a = parseEgovLaw(tree as never);
  assert.equal(a.length, 1);
  assert.equal(a[0].jo, '30-2-4');
  assert.equal(a[0].midashi, '契約の解除等の制限');
  assert.equal(a[0].sho, '第一章 総則');
  assert.equal(a[0].ko.length, 2);
  assert.equal(a[0].ko[0].go[0].text, '第一号');
  assert.equal(joKey('35_3_56'), '35-3-56');
  const long = 'あ'.repeat(200);
  assert.ok([...excerpt(long)!].length <= 125);
});

test('registries: 和暦 dates, METI rows without 代表者, wrapped names', () => {
  assert.equal(warekiToIso('令和８年９月24日現在'), '2026-09-24');
  assert.equal(warekiToIso('令和8年11月末現在'), '2026-11-30');
  const text = [
    '  関東経済産業局      株式会社テストカード           東京都    港区一丁目1番1号                 山田 太郎    関東(包)第1号',
    '               アメリカン・テスト・インコーポレ',
    '                                               合衆国     ンター（登記上の本店）                                 鈴木 一郎    関東(包)第64号',
    '               イテッド',
  ].join('\n');
  const rows = parseMetiText(text, { file: 't', seido: 'houkatsu-shinyo-konyu-assen-toroku' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].meisho, '株式会社テストカード');
  assert.equal(rows[0].shokan, '関東経済産業局');
  assert.equal(rows[1].meisho, 'アメリカン・テスト・インコーポレイテッド');
  for (const r of rows) assert.ok(!JSON.stringify(r).includes('山田') && !JSON.stringify(r).includes('鈴木'), '代表者 is never kept');
  assert.equal(nameKey('株式会社ジャックス'), nameKey('ジャックス'));
});

test('payoff matches the issuers\' published examples', () => {
  // JCB: 7万円, 定額1万円, 18.00%, 26日 then 31日 -> 897円, 917円.
  const jcb = payoff({ gankin: 70_000, nenritsu: 0.18, method: 'gankin-teigaku', amount: 10_000, nissuList: [26, 31] });
  assert.deepEqual(jcb.slice(0, 2).map((r) => [r.rishi, r.hensaigaku]), [[897, 10_897], [917, 10_917]]);
  // 三井住友カード (セディナビ) 取引条件: 50,000円 × 15.0% ÷ 12 = 625円.
  assert.equal(payoff({ gankin: 50_000, nenritsu: 0.15, method: 'gankin-teigaku', amount: 10_000, kikan: 'tsukiwari' })[0].rishi, 625);
  // 元利定額: the payment is constant and the schedule ends at zero.
  const g = payoff({ gankin: 100_000, nenritsu: 0.18, method: 'ganri-teigaku', amount: 5_000 });
  assert.equal(g.at(-1)!.zandakaAto, 0);
  assert.ok(g.slice(0, -1).every((r) => r.hensaigaku === 5_000));
  assert.throws(() => payoff({ gankin: 1_000_000, nenritsu: 0.18, method: 'ganri-teigaku', amount: 10_000 }), /negative amortization/);
  assert.equal(ganriKintoGaku(120_000, 0, 12), 10_000);
  assert.deepEqual(risokuSeigen(99_999), { ritsu: 0.2, go: '1' });
  assert.deepEqual(risokuSeigen(1_000_000), { ritsu: 0.15, go: '3' });
});

test('checker: 遅延損害金, キャッシング, 期限の利益, 繰上返済', () => {
  const c = (bunrui: string, extra: Record<string, unknown>) => checkClause({ kiyakuJoId: 'k:jo1', kiyakuId: 'k', bunrui, ...base, ...extra } as never);
  const mufg = c('chien-songaikin', { ritsu: 0.1455, torihiki: 'shopping-ikkai' });
  assert.equal(mufg.find((r) => r.ruleId === 'R-chien-shohisha-9-2')!.kekka, 'tekigo');
  assert.equal(c('chien-songaikin', { ritsu: 0.18, torihiki: 'shopping-ikkai' })[0].kekka, 'futekigo-utagai');
  const cash = c('chien-songaikin', { ritsu: 0.1992, torihiki: 'cashing' });
  assert.ok(cash.some((r) => r.ruleId === 'R-chien-risoku-7' && r.kekka === 'tekigo'));
  assert.ok(!cash.some((r) => r.ruleId === 'R-chien-shohisha-9-2'), '消費者契約法9条 yields to 利息制限法 for loans (11条2項)');
  assert.equal(c('chien-songaikin', { ritsu: 0.21, torihiki: 'cashing' }).find((r) => r.ruleId === 'R-rishi-shusshi-5-2')!.kekka, 'futekigo-utagai');
  assert.equal(c('chien-songaikin', { ritsu: 0.146, torihiki: 'bunkatsu', text: '年14.6%と法定利率を乗じた額のいずれか低い額' }).find((r) => r.ruleId === 'R-chien-kappan-30-3')!.kekka, 'tekigo');
  assert.equal(c('kigen-no-rieki', { torihiki: 'ribo', text: '20日以上の相当な期間を定めてその支払を書面で催告' })[0].kekka, 'tekigo');
  assert.equal(c('kigen-no-rieki', { torihiki: 'ribo', text: '一部でも遅滞したとき' })[0].kekka, 'yo-kakunin');
  assert.equal(c('kuriage-hensai', { text: '当社の承認を得ることにより' })[0].kekka, 'hypothesis');
  assert.equal(c('other', {})[0].kekka, 'taisho-gai');
  assert.equal(c('rishi', { ritsu: 0.18 })[0].kekka, 'yo-kakunin', '18% is lawful only below 1,000,000円 of principal');
  assert.equal(toFraction('14.55'), 0.1455);
  assert.equal(toFraction(0.2), 0.2);
});

test('owner contract template is requiresOwner and runs through the same rules', () => {
  assert.equal(CONTRACT_TEMPLATE.requiresOwner, true);
  const r = checkContract({ kiyakuId: 'kiyaku:owner:x:2026-01', han: 'v', sourceUrl: 'https://example.invalid/', retrievedAt: base.retrievedAt, clauses: [{ jo: 112, bunrui: 'chien-songaikin', torihiki: 'shopping-ikkai', ritsu: 0.1455 }] });
  assert.equal(r[0].kiyakuJoId, 'kiyaku:owner:x:2026-01:jo112');
  assert.equal(r[0].kekka, 'tekigo');
});

test('validation fails closed on missing provenance, long excerpts and personal data', () => {
  const ok = fact('Shokancho', 's', { meisho: 'x', ...base, confidence: 1, jotai: 'observed' });
  assert.equal(validateFacts([ok]).ok, true);
  const bad = [
    fact('Shokancho', 'a', { meisho: 'x', retrievedAt: base.retrievedAt, han: 't', confidence: 1, jotai: 'observed' }),
    fact('HoreiJo', 'b', { bassui: 'あ'.repeat(126), ...base, confidence: 1, jotai: 'observed' }),
    fact('Shokancho', 'c', { meisho: 'x', url: 'mail me at someone@example.com', ...base, confidence: 1, jotai: 'observed' }),
    fact('Shokancho', 'd', { meisho: 'x', ...base, confidence: 1, jotai: 'guess' }),
  ];
  const v = validateFacts(bad);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('sourceUrl')));
  assert.ok(v.errors.some((e) => e.includes('bassui')));
  assert.ok(v.errors.some((e) => e.includes('personal')));
  assert.ok(v.errors.some((e) => e.includes('jotai')));
  assert.throws(() => fact('Shokancho', 'e', { nope: 1 }), /no property nope/);
});

test('kotoba/oac/v1 module matches OBJECT_TYPES 1:1', () => {
  const file = fs.readFileSync(path.join(ROOT, 'ontology/kinyu-horitsu/kinyu-horitsu.kotoba'), 'utf8');
  assert.equal(file, kotobaModule(), 'regenerate with: node scripts/kinyu-horitsu.mts kotoba');
});

test('end to end: committed data -> validated shards -> verified union -> example SELECTs', async () => {
  const ds = await buildDataset({ sibling: [] });
  assert.equal(ds.validation.ok, true, ds.validation.errors.slice(0, 5).join('\n'));
  const cov = coverage(ds.all);
  assert.ok(cov['horei.statutes'] >= 30);
  assert.ok(cov['horeiJo.articles'] > 6_000);
  assert.ok(cov['jigyosha.shinkin'] >= 250 && cov['jigyosha.shinkumi'] >= 140);
  assert.ok(cov['jigyosha.houkatsu (クレジットカード等)'] >= 200);
  for (const d of ds.domains) for (const part of shardFacts(d.facts)) assert.ok(part.length <= SHARD_BUDGET.maxFacts && quadEstimate(part) <= SHARD_BUDGET.maxQuads);
  // Build only core + one statute shard here (the full build is the CLI's job), then query the verified union.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinyu-'));
  const store = new KinyuStore(dir);
  const shards = [];
  for (const d of ds.domains.filter((x) => x.domain === 'core' || x.domain === 'horei-329AC0000000100')) {
    for (const [i, part] of shardFacts(d.facts).entries()) { const b = buildShard(`${d.domain}/${i}`, part); store.putCar(b.basisCid, b.car); shards.push({ domain: d.domain, part: i, basisCid: b.basisCid, facts: part.length, counts: {} }); }
  }
  const m: Manifest = { schema: 'yataverse.kinyu-horitsu.manifest/v1', scope: 'test', at: base.retrievedAt, prev: null, shards, coverage: cov, notObtainable: [], menseki: MENSEKI };
  const head = store.putManifest(m);
  const u = openDataset(store, head);
  const q = (sql: string) => datasetSql(u.snapshot, sql).rows as Record<string, unknown>[];
  const constraints = q("SELECT t.kekka, h.horeiMeisho, h.joLabel FROM TekigoHantei t JOIN HoreiJo h ON h.horeiJoId = t.horeiJoId WHERE t.kiyakuJoId = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04:jo112:ko1:hyo3'");
  assert.deepEqual(constraints.map((r) => [r.kekka, r.horeiMeisho]), [['tekigo', '消費者契約法']]);
  assert.equal(q("SELECT suuchi FROM Seido WHERE bunrui = 'chien-jogen' ORDER BY suuchi DESC")[0].suuchi, 0.2);
  assert.ok(q("SELECT jigyoshaId FROM KuriageHensai WHERE zengaku = true AND channel LIKE '%web%'").length >= 1);
  const pay = q("SELECT kai, rishi FROM HensaiSchedule WHERE simId = 'sim:jcb-example-70k-18pct' ORDER BY kai");
  assert.deepEqual(pay.slice(0, 2).map((r) => r.rishi), [897, 917]);
  assert.equal(q("SELECT COUNT(*) AS n FROM HoreiJo WHERE horeiId = 'horei:329AC0000000100' AND ko IS NULL")[0].n, 9, '利息制限法 has 9 articles');
  fs.rmSync(dir, { recursive: true, force: true });
});
