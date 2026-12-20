import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXAMPLES, snapshotFacts } from '../scripts/ribo-jal.mts';
import { OBJECT_TYPES, RiboJalStore, SNAPSHOTS, buildSnapshot, danglingLinks, fact, riboJalSqlLocal, toKotoba, type Fact } from '../src/ribo-jal.mts';
import { DATA_DIR, KIYAKU_2023, KIYAKU_2026, payoff, riboKiyakuFacts } from '../src/ribo-kiyaku.mts';
import { jalZentaiFacts } from '../src/jal-zentai.mts';

const kiyaku = riboKiyakuFacts();
const jal = jalZentaiFacts();
const all = [...kiyaku, ...jal];
const typeOf = (f: Fact) => f.id.slice(0, f.id.indexOf(':'));
const rows = (r: any): any[] => r?.result?.rows ?? r?.rows ?? [];

test('every object has its source, retrieval date and confidence', () => {
  for (const f of all) {
    assert.match(String(f.sourceUrl), /^https:\/\//, f.id);
    assert.match(String(f.retrievedAt), /^\d{4}-\d{2}-\d{2}/, f.id);
    assert.ok(typeof f.confidence === 'number' && f.confidence > 0 && f.confidence <= 1, f.id);
    assert.ok(['observed', 'hypothesis', 'conflict', 'blocked'].includes(String(f.jotai)), `${f.id}: ${f.jotai}`);
  }
});

test('terms are stored as short excerpts, never as the full text', () => {
  const data = ['kiyaku-mufg-2023-04.json', 'kiyaku-mufg-2026-10.json'].map((n) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, n), 'utf8')));
  for (const d of data) {
    assert.equal(d.jo.length, 134);
    for (const j of d.jo) {
      assert.ok([...j.bassui].length <= 125, `第${j.jo}条`);
      for (const k of j.ko) { assert.ok([...k.bassui].length <= 125); for (const g of k.go) assert.ok([...g.bassui].length <= 125); }
    }
  }
  for (const f of all) for (const [k, v] of Object.entries(f)) if (typeof v === 'string' && ['bassui'].includes(k)) assert.ok([...v].length <= 125, f.id);
});

test('no personal instance data: no balance, contract number or bank account fields', () => {
  const banned = /^(keiyakuBango|kaiinBango|kadoBango|kozaBango|meigi|zandakaGenzai|riyouGaku|seikyuGaku|shimei|denwa|jusho)$/i;
  for (const o of OBJECT_TYPES) for (const a of Object.keys(o.attributes)) assert.doesNotMatch(a, banned, `${o.id}.${a}`);
  // Content-derived hashes are hex and may happen to be all digits; check everything else.
  const text = JSON.stringify(all.map(({ iri: _i, textHash: _t, htmlSha256: _h, ...rest }) => rest));
  assert.doesNotMatch(text, /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/, 'card-number-like string');
  assert.doesNotMatch(text, /@(gmail|yahoo|icloud)\./i);
});

test('fact() rejects undeclared properties and fills declared ones with null', () => {
  assert.throws(() => fact('Kiyaku', 'x', { nope: 1 }), /no property/);
  const f = fact('Kiyaku', 'x', { kiyakuId: 'x' });
  assert.equal(f.id, 'Kiyaku:x');
  assert.equal(f.meisho, null);
});

test('payoff = balance + daily fee up to the day before + unpaid late damages', () => {
  const p = payoff({ date: '2026-12-20', zandaka: 100_000, nenritsu: 15 });
  assert.equal(p.kaishiBi, '2026-11-16');
  assert.equal(p.nissu, 34);
  assert.equal(p.hiwariTesuryo, Math.floor(100_000 * 0.15 * 34 / 365));
  assert.equal(p.kansaiGaku, 100_000 + p.hiwariTesuryo);
  assert.equal(payoff({ date: '2026-12-20', zandaka: 100_000, nenritsu: 15, miharaiChien: 120 }).kansaiGaku, p.kansaiGaku + 120);
});

test('both snapshots fit the public Worker limits, links resolve and every example returns rows', () => {
  const parts = snapshotFacts();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ribo-jal-'));
  const store = new RiboJalStore(dir);
  const snaps: Record<string, ReturnType<RiboJalStore['load']>> = {};
  for (const name of SNAPSHOTS) {
    assert.deepEqual(danglingLinks(parts[name]), [], name);
    const s = buildSnapshot(parts[name], `ribo-jal.${name}`);
    store.putCar(s.basisCid, s.carBytes);
    snaps[name] = store.load(s.basisCid);
  }
  for (const ex of EXAMPLES) assert.ok(rows(riboJalSqlLocal(snaps[ex.snapshot], ex.sql, 100)).length > 0, ex.name);

  const pre = rows(riboJalSqlLocal(snaps.kiyaku, `SELECT jo FROM KiyakuJo WHERE kiyakuId = '${KIYAKU_2023}' AND bunrui = 'kuriage-hensai' AND level = 'jo' ORDER BY jo`, 50)).map((r) => r.jo);
  for (const jo of [113, 114, 115, 116]) assert.ok(pre.includes(jo), `第${jo}条`);
  const chien = rows(riboJalSqlLocal(snaps.kiyaku, `SELECT kiyakuId, nenritsu FROM ChienSongaikin WHERE go = 3 AND jokyo = 'chitai'`, 10));
  assert.deepEqual(Object.fromEntries(chien.map((r) => [r.kiyakuId, r.nenritsu])), { [KIYAKU_2023]: 14.55, [KIYAKU_2026]: 14.4 });
  const nicos = rows(riboJalSqlLocal(snaps.jal, `SELECT c.meisho FROM JalKado c JOIN Jigyosha j ON j.jigyoshaId = c.hakkoshaId WHERE j.jigyoshaId = 'jigyosha:mitsubishi-ufj-nicos'`, 100));
  assert.ok(nicos.length >= 10);
});

test('the coverage matches what the task asked for', () => {
  const n = (t: string) => all.filter((f) => typeOf(f) === t).length;
  assert.equal(all.filter((f) => typeOf(f) === 'KiyakuJo' && f.kiyakuId === KIYAKU_2023 && f.level === 'jo').length, 134);
  assert.equal(all.filter((f) => typeOf(f) === 'KiyakuJo' && f.kiyakuId === KIYAKU_2026 && f.level === 'jo').length, 134);
  for (const t of ['KuriageHensai', 'Mujun', 'ChienSongaikin', 'Jutou', 'KigenSoshitsu', 'RiyouTeishi', 'ShikakuTorikeshi', 'KozaFurikaeIgai', 'Joutai', 'Seni', 'Kisoku', 'Tesuryo', 'Kishu', 'Kuko', 'JalKado', 'MileJoutai']) assert.ok(n(t) > 0, t);
  assert.equal(n('Kisoku'), 5);
  assert.ok(all.some((f) => typeOf(f) === 'Shutten' && f.status === 'blocked-403'));
});

test('the committed .kotoba matches the ObjectTypes', () => {
  assert.equal(fs.readFileSync(path.join(DATA_DIR, 'ribo-jal.kotoba'), 'utf8'), toKotoba());
});

test('follow-up: rate history picks 18.00% before 2027年2月請求分 and 19.80% from it', () => {
  const r = all.filter((f) => typeOf(f) === 'TesuryoRitsuRireki' && f.burando === 'mufg' && f.shiharaiHoshiki === 'ribo');
  const at = (d: string) => r.filter((f) => String(f.kaishiBi) <= d && String(f.shuryoBi) >= d).map((f) => f.nenritsu);
  assert.deepEqual(at('2027-01-10'), [18]);
  assert.deepEqual(at('2027-02-10'), [19.8]);
  assert.deepEqual(at('2025-05-10'), [15]);
  assert.equal(all.filter((f) => typeOf(f) === 'TesuryoRitsuRireki' && f.shiharaiHoshiki === 'bunkatsu').length, 27);
});

test('follow-up: every group-carrier route resolves both airports and its airline', () => {
  const routes = all.filter((f) => typeOf(f) === 'Koro');
  assert.ok(routes.length >= 90);
  for (const k of routes) { assert.ok(k.shuppatsuKukoId && k.tochakuKukoId, String(k.id)); assert.match(String(k.kokugaishaId), /^kokugaisha:(JAC|NTH|JTA|RAC|JAR)$/); }
  assert.deepEqual(danglingLinks(snapshotFacts().jal), []);
});

test('follow-up: ownership comes from the 有価証券報告書 and blocked pages stay recorded', () => {
  const j = (id: string) => all.find((f) => f.id === `Jigyosha:jigyosha:${id}`)!;
  assert.equal(j('hokkaido-air-system').shusshiHiritsu, 57.4);
  assert.equal(j('jal-payment-port').shusshiHiritsu, 84.9);
  assert.match(String(j('hokkaido-air-system').sourceUrl), /edinet/);
  assert.ok(all.some((f) => typeOf(f) === 'Shutten' && f.url === 'https://www.jal.co.jp/robots.txt' && f.status === 'blocked-403'));
  for (const f of all.filter((x) => ['YoyakuKurasu', 'Yakkan', 'Raunji'].includes(typeOf(x)) && String(x.sourceUrl).includes('jal.co.jp'))) assert.equal(f.jotai, 'hypothesis', f.id);
});
