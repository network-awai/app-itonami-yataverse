// Dataset A of codex:mufg-jal-ontology-sql: MUFGカード個人会員規約 (三菱UFJニコス), リボ払い related.
//
// riboKiyakuFacts() turns the committed per-version data (ontology/ribo-jal/kiyaku-*.json: structure,
// excerpts of at most 125 characters, numbers and text hashes, made by `scripts/ribo-jal.mts kaiseki`)
// and the paraphrases in src/ribo-kiyaku-yoshi.mts into ontology facts. Pure: no network, no clock.
// Nothing here describes a person: balances in examples are placeholders, never a member's statement.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fact, type Fact } from './ribo-jal.mts';
import type { KiyakuData } from './ribo-kiyaku-parse.mts';
import { yoshiTable } from './ribo-kiyaku-yoshi.mts';

export const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../ontology/ribo-jal');
export const RETRIEVED_AT = '2026-12-17';
export const NICOS = 'jigyosha:mitsubishi-ufj-nicos';
export const KIYAKU_2023 = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2023-04';
export const KIYAKU_2026 = 'kiyaku:mitsubishi-ufj-nicos:mufg-card-kojin-kaiin:2026-10';

export const PAGES = {
  'mufg-revo': 'https://www.cr.mufg.jp/mufgcard/support/payment_revo/index.html',
  'mufg-payment': 'https://www.cr.mufg.jp/mufgcard/support/payment/index.html',
  'nicos-revo': 'https://www.cr.mufg.jp/nicos/support/payment_revo/index.html',
  'nicos-payment': 'https://www.cr.mufg.jp/nicos/support/payment/index.html',
} as const;

export function loadKiyakuData(dir = DATA_DIR): KiyakuData[] {
  return ['kiyaku-mufg-2023-04.json', 'kiyaku-mufg-2026-10.json'].map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as KiyakuData);
}

// ── Classification of articles (same numbering in both versions) ─────────────

const RANGE = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const BUNRUI: [string, number[]][] = [
  ['ribo-tesuryo', [63, 64, 66, 77]],
  ['bunkatsu-tesuryo', [65]],
  ['shiharai-hoshiki', [...RANGE(56, 62), ...RANGE(67, 76), 78, 79]],
  ['riyou-kanoware', RANGE(37, 43)],
  ['chien-songaikin', [112]],
  ['kuriage-hensai', RANGE(113, 117)],
  ['kigen-no-rieki', [118]],
  ['jutou', [119]],
  ['hiyou', [120]],
  ['riyou-teishi', [128]],
  ['shikaku-torikeshi', [127]],
  ['taikai', [126, 129, 130, 131]],
  ['koza-furikae-igai', [111]],
  ['shimekiri-shiharaibi', [105, 106, 107, 108, 109, 110]],
  ['kiyaku-henkou', [125]],
  ['cashing', RANGE(82, 104)],
];
export function bunruiOf(jo: number): string {
  for (const [k, xs] of BUNRUI) if (xs.includes(jo)) return k;
  return 'other';
}
const RIBO_KANREN = new Set([39, 54, 56, ...RANGE(58, 64), 66, ...RANGE(72, 79), 105, 109, ...RANGE(111, 119), 125, 127, 128]);

/** Paraphrases for 2026年10月30日版 articles whose text changed in a way that matters for リボ払い. */
const YOSHI_2026_HENKOU: Record<number, string> = {
  58: '原則は元利型残高スライド方式、別表1の一般コース',
  63: '別表2の料率による。分割は100円あたり、リボは実質年率',
  72: '元利型残高スライド: 別表1のコースと前月締切残高で決まる額（手数料込み）。手数料が上回れば手数料全額',
  73: '元金型残高スライド: 別表1のコースで決まる元金額に第77条の手数料を加算',
  74: '元利型定額: 第60条で定めた額（手数料込み）。手数料が上回れば手数料全額',
  75: '元金型定額: 第60条で定めた元金額に第77条の手数料を加算',
  112: '遅滞時は種類別に年14.40%、年19.92%、所定遅延損害金率。期限喪失時も同様',
  116: 'ATMでリボ・カードローン残高の一部を前払い。1千円以上1千円単位（ATMにより1万円単位）。Amexは不可',
};

const firstRate = (suchi: string[]) => suchi.find((x) => /%$/.test(x))?.replace(/^年/, '').replace('%', '') ?? null;

function kiyakuFacts(k: KiyakuData, other: KiyakuData | null): Fact[] {
  const out: Fact[] = [];
  const is2023 = k.kiyakuId === KIYAKU_2023;
  const y = yoshiTable();
  const prov = { sourceUrl: k.sourceUrl, retrievedAt: k.retrievedAt, confidence: 0.95, jotai: 'observed' };
  const otherJo = new Map((other?.jo ?? []).map((j) => [j.jo, j]));
  let koSu = 0, goSu = 0;
  for (const j of k.jo) {
    const joId = `${k.kiyakuId}:jo${j.jo}`;
    const o = otherJo.get(j.jo);
    const same = o ? o.hash === j.hash : null;
    let yoshi: string | null, yoshiShubetsu: string;
    if (is2023) { yoshi = y.jo.get(j.jo) ?? null; yoshiShubetsu = yoshi ? 'shudo' : 'none'; }
    else if (same) { yoshi = y.jo.get(j.jo) ?? null; yoshiShubetsu = 'shudo-2023-04-onaji'; }
    else if (YOSHI_2026_HENKOU[j.jo]) { yoshi = YOSHI_2026_HENKOU[j.jo]; yoshiShubetsu = 'shudo'; }
    else { yoshi = `「${j.midashi}」について定める（2023年4月版から文言の変更あり。2023年4月版の要旨: ${y.jo.get(j.jo) ?? '-'}）`; yoshiShubetsu = 'midashi'; }
    const bunrui = bunruiOf(j.jo);
    // 項 and 号 inherit 分類 and リボ関連 from their 条; they record only the non-default values.
    const subBunrui = bunrui === 'other' ? null : bunrui, subRibo = RIBO_KANREN.has(j.jo) ? true : null;
    out.push(fact('KiyakuJo', joId, {
      kiyakuJoId: joId, kiyakuId: k.kiyakuId, level: 'jo', jo: j.jo, midashi: j.midashi, hen: j.hen, sho: j.sho, setsu: j.setsu,
      bassui: j.bassui, yoshi, yoshiShubetsu, bunrui, ritsu: firstRate(j.suchi), suchi: j.suchi.join(' ') || null, riboKanren: RIBO_KANREN.has(j.jo),
      kaiteiSa: same === null ? null : same ? 'onaji' : 'henkou', textHash: j.hash, han: k.han, ...prov,
      confidence: yoshiShubetsu === 'midashi' ? 0.7 : 0.95,
    }));
    for (const ko of j.ko) {
      koSu += 1;
      const koId = `${joId}:ko${ko.ko}`;
      const oko = o?.ko.find((x) => x.ko === ko.ko);
      const koSame = oko ? oko.hash === ko.hash : null;
      const koYoshi = (is2023 || koSame) ? y.ko.get(`${j.jo}:${ko.ko}:`) ?? null : null;
      // A later version repeats an unchanged 項 only for リボ-related articles; the rest is the 2023-04 row with the same textHash.
      const koEmit = is2023 || koSame !== true || RIBO_KANREN.has(j.jo);
      if (koEmit) out.push(fact('KiyakuJo', koId, {
        kiyakuJoId: koId, kiyakuId: k.kiyakuId, level: 'ko', jo: j.jo, ko: ko.ko, oyaId: joId, bassui: ko.bassui,
        yoshi: koYoshi, yoshiShubetsu: koYoshi ? (is2023 ? 'shudo' : 'shudo-2023-04-onaji') : null, bunrui: subBunrui, ritsu: firstRate(ko.suchi), suchi: ko.suchi.join(' ') || null,
        riboKanren: subRibo, kaiteiSa: koSame === null ? null : koSame ? 'onaji' : 'henkou', ...prov,
      }));
      for (const g of ko.go) {
        goSu += 1;
        const goId = `${koId}:go${g.go}`;
        const ogo = oko?.go.find((x) => x.go === g.go);
        const goSame = ogo ? ogo.hash === g.hash : null;
        const goYoshi = (is2023 || goSame) ? y.ko.get(`${j.jo}:${ko.ko}:${g.go}`) ?? null : null;
        if (koEmit && (is2023 || goSame !== true || RIBO_KANREN.has(j.jo))) out.push(fact('KiyakuJo', goId, {
          kiyakuJoId: goId, kiyakuId: k.kiyakuId, level: 'go', jo: j.jo, ko: ko.ko, go: g.go, oyaId: koId, bassui: g.bassui,
          yoshi: goYoshi, yoshiShubetsu: goYoshi ? (is2023 ? 'shudo' : 'shudo-2023-04-onaji') : null, bunrui: subBunrui, ritsu: firstRate(g.suchi), suchi: g.suchi.join(' ') || null,
          riboKanren: subRibo, kaiteiSa: goSame === null ? null : goSame ? 'onaji' : 'henkou', ...prov,
        }));
      }
    }
  }
  out.unshift(fact('Kiyaku', k.kiyakuId, {
    kiyakuId: k.kiyakuId, jigyoshaId: k.jigyoshaId, meisho: k.meisho, han: k.han, kaiteiBi: k.kaiteiBi, genko: !is2023,
    maeKiyakuId: is2023 ? null : KIYAKU_2023, joSu: k.jo.length, koSu, goSu, htmlSha256: k.htmlSha256, ...prov,
  }));
  return out;
}

// ── 別表, courses, fee rates ─────────────────────────────────────────────────

const MAN = 10_000;
type DanSpec = [kagen: number, jogen: number | null, gaku: number];
function kosu(out: Fact[], kiyakuId: string, src: string, id: string, hoshiki: string, kosuMei: string, betsuhyoBan: number, kanrenJo: string, gentei: boolean, dan: DanSpec[], kasan: { tani: number; gaku: number } | null, tesuryoKomi: boolean, bikou: string | null = null, gazo = false) {
  const kosuId = `${kiyakuId}:kosu:${id}`;
  const prov = { sourceUrl: src, retrievedAt: RETRIEVED_AT, confidence: gazo ? 0.85 : 0.95, jotai: 'observed' };
  out.push(fact('RiboKosu', kosuId, { kosuId, kiyakuId, hoshiki, kosuMei, betsuhyoId: `${kiyakuId}:betsuhyo${betsuhyoBan}`, kanrenJo, gentei, bikou, ...prov }));
  dan.forEach(([kagen, jogen, gaku], i) => {
    const last = i === dan.length - 1 && kasan;
    out.push(fact('RiboKosuDan', `${kosuId}:dan${i + 1}`, { danId: `${kosuId}:dan${i + 1}`, kosuId, zandakaKagen: kagen, zandakaJogen: jogen, shiharaiGaku: gaku, kasanTani: last ? kasan.tani : null, kasanGaku: last ? kasan.gaku : null, tesuryoKomi, ...prov }));
  });
}

function betsuhyoFacts(): Fact[] {
  const out: Fact[] = [];
  const u23 = 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/index_02.html';
  const u26 = 'https://www.cr.mufg.jp/member/rule/mufgcard/agreement.html';
  const p23 = { sourceUrl: u23, retrievedAt: RETRIEVED_AT, confidence: 0.95, jotai: 'observed' };
  const p26 = { sourceUrl: u26, retrievedAt: RETRIEVED_AT, confidence: 0.95, jotai: 'observed' };
  const bh = (kiyakuId: string, ban: number, midashi: string, kanrenJo: string, naiyo: string, gazoUrl: string | null, hoho: string, prov: object) =>
    out.push(fact('Betsuhyo', `${kiyakuId}:betsuhyo${ban}`, { betsuhyoId: `${kiyakuId}:betsuhyo${ban}`, kiyakuId, ban, midashi, kanrenJo, naiyo, gazoUrl, shutokuHoho: hoho, ...prov }));
  bh(KIYAKU_2023, 1, '元金定額リボルビング払い〔定額方式〕の支払コース', '58,59,60,72', 'A/Bコース: 残高50万円以下 1万/2万円、100万円以下 2万/3万円、超 3万/4万円（元金）', null, 'html', p23);
  bh(KIYAKU_2023, 2, '元利定額リボルビング払い〔定額方式〕の支払コース', '58,59,60,73', '別表1と同額だが手数料込みの弁済金', null, 'html', p23);
  bh(KIYAKU_2023, 3, '元金定額リボルビング払い〔残高スライド方式〕の支払コース', '59,60,74', '標準/長期: 10万円以下 1万/5千円、20万円以下 2万/1万円、以降10万円ごとに 1万/5千円加算（元金）', null, 'html', p23);
  bh(KIYAKU_2023, 4, '元利定額リボルビング払い〔残高スライド方式〕の支払コース', '59,60,75', '別表3と同額だが手数料込みの弁済金', null, 'html', p23);
  bh(KIYAKU_2023, 5, 'ショッピング利用手数料の手数料率表', '63', 'リボ 実質年率15.00%。分割 3回12.25%〜15回以上15.00%。1・2回とボーナス一括は0%', 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/img/index_02_img_02.jpg', 'image-read', { ...p23, confidence: 0.9 });
  bh(KIYAKU_2023, 6, 'ATM利用手数料', '99', '融資金1万円以下 110円、1万円超 220円（消費税込）', null, 'html', p23);
  bh(KIYAKU_2026, 1, '残高スライド方式の支払コース', '58,59,60,72,73', '一般・5千円・1万円〜5万円の7コース。元利型は手数料込みの額、元金型は元金額', 'https://www.cr.mufg.jp/member/rule/mufgcard/img/m_personal_002.gif', 'image-read', { ...p26, confidence: 0.9 });
  bh(KIYAKU_2026, 2, 'ショッピング利用手数料の手数料率表', '63', 'リボ 実質年率19.80%（2027年2月請求分から）。分割 3回16.25%〜15回以上19.75%（2027年1月請求分から）', null, 'html', p26);
  bh(KIYAKU_2026, 3, 'ATM利用手数料', '99', '融資金1万円以下 110円、1万円超 220円（消費税込）', null, 'html', p26);

  // 2023-04 courses (別表1-4)
  const teigaku = (a: number, b: number, c: number): DanSpec[] => [[0, 50 * MAN, a], [50 * MAN + 1, 100 * MAN, b], [100 * MAN + 1, null, c]];
  kosu(out, KIYAKU_2023, u23, 'ganmoto-teigaku:A', 'ganmoto-teigaku', 'Aコース', 1, '58,72', true, teigaku(1 * MAN, 2 * MAN, 3 * MAN), null, false, '第58条第1項の原則');
  kosu(out, KIYAKU_2023, u23, 'ganmoto-teigaku:B', 'ganmoto-teigaku', 'Bコース', 1, '59,72', false, teigaku(2 * MAN, 3 * MAN, 4 * MAN), null, false);
  kosu(out, KIYAKU_2023, u23, 'ganri-teigaku:A', 'ganri-teigaku', 'Aコース', 2, '58,73', false, teigaku(1 * MAN, 2 * MAN, 3 * MAN), null, true, '第58条第2項: 一部のカードの原則');
  kosu(out, KIYAKU_2023, u23, 'ganri-teigaku:B', 'ganri-teigaku', 'Bコース', 2, '59,73', false, teigaku(2 * MAN, 3 * MAN, 4 * MAN), null, true);
  const slide = (a: number, b: number): DanSpec[] => [[0, 10 * MAN, a], [10 * MAN + 1, 20 * MAN, b]];
  kosu(out, KIYAKU_2023, u23, 'ganmoto-slide:hyojun', 'ganmoto-zandaka-slide', '標準コース', 3, '59,74', false, slide(1 * MAN, 2 * MAN), { tani: 10 * MAN, gaku: 1 * MAN }, false);
  kosu(out, KIYAKU_2023, u23, 'ganmoto-slide:choki', 'ganmoto-zandaka-slide', '長期コース', 3, '59,74', false, slide(5_000, 1 * MAN), { tani: 10 * MAN, gaku: 5_000 }, false);
  kosu(out, KIYAKU_2023, u23, 'ganri-slide:hyojun', 'ganri-zandaka-slide', '標準コース', 4, '59,75', false, slide(1 * MAN, 2 * MAN), { tani: 10 * MAN, gaku: 1 * MAN }, true);
  kosu(out, KIYAKU_2023, u23, 'ganri-slide:choki', 'ganri-zandaka-slide', '長期コース', 4, '59,75', false, slide(5_000, 1 * MAN), { tani: 10 * MAN, gaku: 5_000 }, true);

  // 2026-10 courses (別表1, image): columns 10万以下, 〜20万, 〜30万, 〜40万, 〜50万, 〜60万, then per 10万
  const cols = [10, 20, 30, 40, 50, 60].map((x) => x * MAN);
  const tiers = (gaku: number[], kasanGaku: number) => ({ dan: gaku.map((g, i): DanSpec => [i === 0 ? 0 : cols[i - 1] + 1, cols[i], g]), kasan: { tani: 10 * MAN, gaku: kasanGaku } });
  const courses: [string, string, number[], number][] = [
    ['ippan', '一般コース', [5_000, 10_000, 15_000, 20_000, 25_000, 30_000], 5_000],
    ['5sen', '5千円コース', [5_000, 10_000, 15_000, 20_000, 25_000, 30_000], 5_000],
    ['1man', '1万円コース', [10_000, 20_000, 30_000, 40_000, 50_000, 60_000], 10_000],
    ['2man', '2万円コース', [20_000, 20_000, 30_000, 40_000, 50_000, 60_000], 10_000],
    ['3man', '3万円コース', [30_000, 30_000, 30_000, 40_000, 50_000, 60_000], 10_000],
    ['4man', '4万円コース', [40_000, 40_000, 40_000, 40_000, 50_000, 60_000], 10_000],
    ['5man', '5万円コース', [50_000, 50_000, 50_000, 50_000, 50_000, 60_000], 10_000],
  ];
  for (const [id, mei, gaku, add] of courses) {
    const t = tiers(gaku, add);
    // The last tier (50万超60万以下) carries the per-10万 increment above 60万.
    kosu(out, KIYAKU_2026, u26, `ganri-slide:${id}`, 'ganri-zandaka-slide', mei, 1, '58,72', id === 'ippan', t.dan, t.kasan, true, id === 'ippan' ? '第58条の原則（元利型残高スライド・一般コース）' : null, true);
    kosu(out, KIYAKU_2026, u26, `ganmoto-slide:${id}`, 'ganmoto-zandaka-slide', mei, 1, '73', false, t.dan, t.kasan, false, null, true);
  }

  // Fee rates
  const tes = (kiyakuId: string, src: string, hoshiki: string, kaisu: number | null, kikan: string, rate: number, per100: number | null, jo: string, shiki: string, kaishi: string | null, conf: number) =>
    out.push(fact('Tesuryo', `${kiyakuId}:tesuryo:${hoshiki}${kaisu ? `:${kaisu}` : ''}`, { tesuryoId: `${kiyakuId}:tesuryo:${hoshiki}${kaisu ? `:${kaisu}` : ''}`, kiyakuId, shiharaiHoshiki: hoshiki, kaisu, kikanTsuki: kikan, jisshitsuNenritsu: rate, hyakuEnAtari: per100, kanrenJo: jo, keisanShiki: shiki, tekiyoKaishi: kaishi, sourceUrl: src, retrievedAt: RETRIEVED_AT, confidence: conf, jotai: 'observed' }));
  const BUN = '利用代金×100円あたり手数料額÷100（1円未満切捨て）';
  const RIBO = '所定ショッピングリボ残高×実質年率÷365 を日ごとに合計（1円未満切捨て）';
  const b23: [number, number, number][] = [[1, 0, 0], [2, 0, 0], [3, 12.25, 2.04], [5, 13.5, 3.4], [6, 13.75, 4.08], [10, 14.5, 6.8], [12, 14.75, 8.16], [15, 15, 10.2], [18, 15, 12.24], [20, 15, 13.6], [24, 15, 16.32]];
  for (const [n, r, p] of b23) tes(KIYAKU_2023, u23, n <= 2 ? `${n}-kai` : 'bunkatsu', n <= 2 ? null : n, String(n), r, p, '63,65', BUN, null, 0.9);
  tes(KIYAKU_2023, u23, 'bonus-ikkatsu', null, '1〜6', 0, 0, '63', '手数料なし', null, 0.9);
  tes(KIYAKU_2023, u23, 'ribo', null, '残高とコースで変動', 15, null, '63,66,77', RIBO, null, 0.9);
  const b26: [number, number, number][] = [[1, 0, 0], [2, 0, 0], [3, 16.25, 2.73], [5, 18, 4.55], [6, 18.5, 5.46], [10, 19.5, 9.1], [12, 19.5, 10.92], [15, 19.75, 13.65], [18, 19.75, 16.38], [20, 19.75, 18.2], [24, 19.75, 21.84]];
  for (const [n, r, p] of b26) tes(KIYAKU_2026, u26, n <= 2 ? `${n}-kai` : 'bunkatsu', n <= 2 ? null : n, String(n), r, p, '63,65', BUN, n <= 2 ? null : '2027年1月請求分（2026-11-16以降の利用分）', 0.9);
  tes(KIYAKU_2026, u26, 'bonus-ikkatsu', null, '1〜6', 0, 0, '63', '手数料なし', null, 0.9);
  tes(KIYAKU_2026, u26, 'ribo', null, '残高とコースで変動', 19.8, null, '63,66,77', RIBO, '2027年2月請求分', 0.9);
  return out;
}

// ── 遅延損害金 (第112条) ─────────────────────────────────────────────────────

function chienFacts(): Fact[] {
  const out: Fact[] = [];
  const rows: [string, number, string, string][] = [
    ['chitai', 1, 'ショッピング利用代金および手数料', '分割払い、ボーナス併用分割払い'],
    ['chitai', 2, 'ショッピング利用代金', '2回払い、ボーナス一括払い'],
    ['chitai', 3, 'ショッピング利用代金', '1回払い、リボルビング払い'],
    ['chitai', 4, 'キャッシングサービスおよびカードローン融資金', '-'],
    ['chitai', 5, '他の当社所定の金銭債務（リボのショッピング利用手数料等を除く）', '-'],
  ];
  for (const [kiyakuId, std, src] of [[KIYAKU_2023, 14.55, 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/index_02.html'], [KIYAKU_2026, 14.4, 'https://www.cr.mufg.jp/member/rule/mufgcard/agreement.html']] as const) {
    for (const jokyo of ['chitai', 'kigen-soshitsu']) {
      for (const [, go, saimu, hoshiki] of rows) {
        const ko = jokyo === 'chitai' ? 1 : 2;
        const shotei = go === 2 || (go === 1 && (jokyo === 'kigen-soshitsu' || kiyakuId === KIYAKU_2026));
        const nenritsu = shotei ? null : go === 4 ? 19.92 : std;
        const base = jokyo === 'chitai' ? '遅滞額' : '期限の利益を喪失した額';
        const shiki = go === 1 && jokyo === 'chitai' && kiyakuId === KIYAKU_2023
          ? `min(${base}×年${std}%÷365, 残債務×所定遅延損害金率÷365)`
          : `${base}×${shotei ? '所定遅延損害金率' : `年${nenritsu}%`}÷365（日割、${jokyo === 'chitai' ? '約定支払日の翌日' : '期限の利益喪失日の翌日'}から支払済みまで）`;
        const id = `${kiyakuId}:chien:${jokyo}:${go}`;
        out.push(fact('ChienSongaikin', id, { chienId: id, kiyakuId, kiyakuJoId: `${kiyakuId}:jo112:ko${ko}`, jokyo, go, saimuShurui: saimu, shiharaiHoshiki: hoshiki, nenritsu: go === 1 && jokyo === 'chitai' && kiyakuId === KIYAKU_2023 ? std : nenritsu, shoteiRitsu: shotei || (go === 1 && jokyo === 'chitai'), shiki, sourceUrl: src, retrievedAt: RETRIEVED_AT, confidence: 0.95, jotai: 'observed' }));
      }
    }
  }
  return out;
}

// ── 繰上返済 channels and the MUFGカード / NICOSカード conflict ───────────────

const CH: [peji: keyof typeof PAGES, kubun: string, channel: string, hoho: string, tani: string, joken: string, jo: string][] = [
  ['mufg-revo', 'ichibu', 'ATM', 'ATM入金', '1千円', '手数料無料、元金のみ。家族カード・Amexは不可。23:45-0:05は利用不可', '116'],
  ['mufg-revo', 'zogaku', 'WEB', '口座引落', '1万円', '会員サイトで次回支払額を増額（臨時加算）。前月15日までの利用分が対象', '79'],
  ['mufg-revo', 'zogaku', '電話', '口座引落', '1千円', '電話で次回支払額を増額', '79'],
  ['mufg-revo', 'zengaku', 'WEB', '口座引落', '1万円', 'リボ残高以上の額を1万円単位で臨時加算返済に登録', '79,114'],
  ['mufg-revo', 'ichibu', '電話', '口座振込', '1円', '元金のみ。事前返済WEB受付サービスは一部返済に非対応', '113,114'],
  ['mufg-revo', 'zengaku', 'WEB', '口座振込', '-', '事前返済WEB受付サービス（ID不要、振込先はSMS）。元金と手数料全額、振込手数料は会員負担', '113,114'],
  ['mufg-revo', 'zengaku', '電話', '口座振込', '-', '電話で申込み、指定口座へ振込。元金と手数料全額', '113,114'],
  ['mufg-payment', 'ichibu', 'ATM', 'ATM入金', '1千円', '手数料無料、元金のみ。家族カード・Amexは不可', '116'],
  ['mufg-payment', 'zogaku', 'WEB', '口座引落', '1万円', '次回支払額を増額して支払日に引落', '79'],
  ['mufg-payment', 'zengaku', 'WEB', '口座振込', '-', '事前返済WEB受付サービス', '113,114'],
  ['mufg-payment', 'ichibu', '電話', '口座振込', '1円', '希望日に指定口座へ振込。全額も電話で可', '113,114'],
  ['nicos-revo', 'ichibu', 'ATM', 'ATM入金', '金融機関・時間帯で異なる', '手数料無料。家族カード不可。キャッシングリボは21-24時不可、ショッピングリボは13日と月末の21-24時不可', '116'],
  ['nicos-revo', 'zogaku', 'WEB', '口座引落', '1万円', 'WEBサービスでリボお支払いコース金額を増額。当月12日まで', '79'],
  ['nicos-revo', 'zogaku', '電話', '口座引落', 'ショッピング5千円・キャッシング1万円', 'NICOSコールセンター。当月13日まで', '79'],
  ['nicos-revo', 'zengaku', 'WEB', '口座引落', '-', '表の△: 99万円まで', '79,114'],
  ['nicos-revo', 'zengaku', '電話', '口座引落', '-', '表の○', '79,114'],
  ['nicos-revo', 'ichibu', '電話', '口座振込', '記載なし', '電話でのみ受付', '113,114'],
  ['nicos-revo', 'zengaku', '電話', '口座振込', '-', '電話でのみ受付（元金・手数料・利息）。WEBは×', '113,114'],
  ['nicos-payment', 'ichibu', 'ATM', 'ATM入金', '記載なし', 'nicos-revo と同じ（表の○）', '116'],
  ['nicos-payment', 'zengaku', 'WEB', '口座引落', '-', '表の△（99万円まで）', '79,114'],
  ['nicos-payment', 'zengaku', '電話', '口座引落', '-', '表の○', '79,114'],
  ['nicos-payment', 'zengaku', '電話', '口座振込', '-', '電話で受付、振込手数料は会員負担', '113,114'],
];

const MUJUN: [id: string, topic: string, mufg: string, nicos: string, juyodo: string, jo: string][] = [
  ['zengaku-furikomi-web', '全額繰上返済（口座振込）のWEB受付', '事前返済WEB受付サービスで可（ID不要、SMSで振込先）', 'WEBは×、電話のみ', 'high', '113,114'],
  ['ichibu-furikomi-tani', '一部繰上返済（口座振込）の単位', '電話で元金1円単位', '電話でのみ受付、単位の記載なし', 'medium', '114'],
  ['atm-tani', 'ATMでの一部返済の単位', '1千円単位、元金のみ', '金融機関と時間帯で異なる', 'medium', '116'],
  ['atm-jikan', 'ATMの利用時間制限', '23:45-0:05は不可', 'キャッシングリボは21-24時、ショッピングリボは13日と月末の21-24時に不可', 'low', '116'],
  ['zogaku-denwa-tani', '電話での増額（臨時加算）の単位', '1千円単位', 'ショッピング5千円・キャッシング1万円単位', 'medium', '79'],
  ['zogaku-kigen', '増額の申込期限', '支払月により異なる（前月15日までの利用分）', 'WEBは当月12日、電話は当月13日まで', 'low', '79'],
  ['zengaku-hikiotoshi-web', '全額返済（口座引落）のWEB上限', '残高以上を1万円単位で登録（上限の記載なし）', '△: 99万円まで', 'medium', '79,114'],
  ['atm-kiyaku-2023', 'ATM一部返済の単位: 規約2023年4月版 第116条第2項 vs MUFGカードのページ', '規約2023年4月版は「1万円以上1万円単位（ATMにより1千円単位）」、ページは1千円単位', '規約2026年10月版は1千円単位（ATMにより1万円単位）でページと一致', 'low', '116'],
];

function kuriageFacts(): Fact[] {
  const out: Fact[] = [];
  const seen = new Map<string, number>();
  for (const [peji, kubun, channel, hoho, tani, joken, jo] of CH) {
    const base = `kuriage:${peji}:${kubun}:${channel}:${hoho}`;
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    const id = n === 1 ? base : `${base}:${n}`;
    out.push(fact('KuriageHensai', id, { kuriageId: id, peji, burando: peji.startsWith('mufg') ? 'mufg' : 'nicos', kubun, channel, hoho, tani, joken, kanrenJo: jo, sourceUrl: PAGES[peji], retrievedAt: RETRIEVED_AT, confidence: joken.startsWith('表') ? 0.75 : 0.85, jotai: 'observed' }));
  }
  for (const [id, topic, mufg, nicos, juyodo, jo] of MUJUN) {
    out.push(fact('Mujun', `mujun:${id}`, { mujunId: `mujun:${id}`, topic, mufgSetsumei: mufg, nicosSetsumei: nicos, juyodo, kanrenJo: jo, sourceUrl: `${PAGES['mufg-revo']} ${PAGES['nicos-revo']}`, retrievedAt: RETRIEVED_AT, confidence: 0.8, jotai: 'conflict' }));
  }
  return out;
}

// ── Conditions (第111, 118, 119, 127, 128条), states, rules R1-R5, payoff ─────

function jokenFacts(have: Set<string>): Fact[] {
  const out: Fact[] = [];
  const y = yoshiTable();
  const SPEC: [type: string, jo: number, koka: string, saikoku: boolean | null][] = [
    ['KozaFurikaeIgai', 111, '口座振替は使えず、振込・払込票・コンビニ払い等で支払う', null],
    ['KigenSoshitsu', 118, '当該債務全額をただちに支払う。以後の遅延損害金は第112条第2項', null],
    ['Jutou', 119, '当社所定の順序・方法でいずれかの債務に充当（第113条・第116条の弁済を除く）', null],
    ['ShikakuTorikeshi', 127, '会員資格の取消（契約解除）', null],
    ['RiyouTeishi', 128, 'カード等の利用の全部または一部を停止', null],
  ];
  for (const kiyakuId of [KIYAKU_2023, KIYAKU_2026]) {
    for (const [type, jo, koka, saikoku] of SPEC) {
      for (const [key, yoshi] of y.ko) {
        const [j, ko, go] = key.split(':');
        if (Number(j) !== jo) continue;
        const target = `${kiyakuId}:jo${jo}:ko${ko}${go ? `:go${go}` : ''}`;
        if (!have.has(`KiyakuJo:${target}`)) continue;
        const id = `${target}:${type}`;
        const sk = jo === 127 ? (ko === '3' ? true : false) : jo === 118 ? (ko === '2' ? true : false) : saikoku;
        out.push(fact(type, id, { jokenId: id, kiyakuId, kiyakuJoId: target, jiyu: yoshi, koka: jo === 118 && ko === '2' ? '当社の請求により期限の利益を喪失し全額をただちに支払う' : koka, saikoku: sk,
          sourceUrl: kiyakuId === KIYAKU_2023 ? 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/index_02.html' : 'https://www.cr.mufg.jp/member/rule/mufgcard/agreement.html',
          retrievedAt: RETRIEVED_AT, confidence: kiyakuId === KIYAKU_2023 ? 0.9 : 0.75, jotai: kiyakuId === KIYAKU_2023 ? 'observed' : 'hypothesis' }));
      }
    }
  }
  return out;
}

export const JOUTAI: [string, string, string, string][] = [
  ['seijou', 'Normal（正常）', '約定どおりに支払われている。手数料は日割で発生（第66条）', '66,105'],
  ['tsuchizumi', 'Notified（請求確定・通知済み）', '締切日（15日）を過ぎ、約定支払日の請求額がWEB明細等で通知された', '105,107,77'],
  ['chien', 'Overdue（延滞）', '約定支払日に支払がない。遅延損害金が日割で発生し、利用停止がありうる', '110,111,112,128'],
  ['kigen-soshitsu', 'Accelerated（期限の利益喪失）', '残債務全額をただちに支払う義務。遅延損害金は全額に対して', '112,118,127'],
  ['kansai', 'Paid（完済）', 'リボ残高・手数料・遅延損害金がすべて0', '113,114,116'],
];
export const SENI: [string, string, string, string, string][] = [
  ['seijou', 'tsuchizumi', '締切日（毎月15日）が経過し、翌月10日の約定支払額が確定・通知される', '105,107', 'R1'],
  ['tsuchizumi', 'seijou', '約定支払日（10日、休業日なら翌営業日）に口座振替で支払われる', '105,109', 'R1'],
  ['tsuchizumi', 'chien', '約定支払日に口座振替ができない（残高不足等）', '109,110,112', 'R2'],
  ['chien', 'seijou', '遅滞額と遅延損害金が再振替・振込で支払われる（不足分は第119条で充当）', '110,111,119', 'R4'],
  ['chien', 'kigen-soshitsu', '割賦販売法の書面催告（20日以上の期間）後も支払がない（リボは第118条第1項第3号）', '118', 'R5'],
  ['seijou', 'kigen-soshitsu', '支払停止・破産等の申立て等（第118条第1項第4号）、または当社の請求（同条第2項）', '118', 'R5'],
  ['seijou', 'kansai', '全額の繰上返済（振込）：残高＋弁済日前日までの手数料', '113,114', 'R3'],
  ['tsuchizumi', 'kansai', '全額の繰上返済。確定済みの請求分と未確定の日割手数料を含む', '113,114', 'R3'],
  ['chien', 'kansai', '残高・手数料・遅延損害金をすべて支払う', '112,114,119', 'R3'],
  ['kigen-soshitsu', 'kansai', '残債務全額と遅延損害金を支払う', '112,118', 'R5'],
];
export const KISOKU: [string, string, string, string, string, string][] = [
  ['R1', 'リボ手数料の日割計算', 'リボ残高がある日', '所定ショッピングリボ残高（遅滞分と初回締切前の利用を除き100円未満切捨て）に実質年率を掛け365で割った額を日ごとに合計、1円未満切捨て。約定支払日には2か月前の締切翌日から前月締切までの分を払う', 'Σ floor100(残高_d)×率÷365', '66,77'],
  ['R2', 'リボの遅延損害金', '約定支払日に支払を遅滞', '遅滞したショッピング利用代金（元金）×年率÷365×遅滞日数。リボのショッピング利用手数料には遅延損害金を付けない', '遅滞元金×年14.55%（2026年10月版は14.40%）÷365×日数', '112'],
  ['R3', '約定支払日前の弁済（繰上返済）', '事前に通知し承認を得る（ATMは第116条）', '一部: 残高と手数料の範囲で1円以上の任意額。全額: 残高＋弁済日前日までの手数料（第66条を準用）', 'payoff(D) = 残高 + Σ_{d<D} 日割手数料 + 未払遅延損害金', '113,114,116'],
  ['R4', '充当', '支払額が全債務に足りない', '当社所定の順序・方法でいずれかの債務に充当。第113条・第116条の繰上返済は指定の債務に充てる', '-', '119'],
  ['R5', '期限の利益の喪失', '第118条の事由（当然喪失／請求喪失）', '残債務全額をただちに支払う。遅延損害金は第112条第2項。利用停止（第128条）・資格取消（第127条）がありうる', '-', '112,118,127,128'],
];

/** Day after `d` (YYYY-MM-DD), UTC calendar arithmetic. */
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

/**
 * First day whose revolving fee is not yet paid, for reference date `date`, assuming every 10th-day debit
 * succeeded (第105条: 締切 15日, 約定支払日 10日; 第77条: the 10th of month m pays the fee from the 16th of
 * month m-2 through the 15th of month m-1). Holidays that move the 10th are ignored.
 */
export function hiwariKaishi(date: string): { kaishiBi: string; nissu: number; shimekiriBi: string; shiharaiBi: string } {
  const [y, m, dd] = date.split('-').map(Number);
  const monthStart = (yy: number, mm: number) => { const t = new Date(Date.UTC(yy, mm - 1, 1)); return [t.getUTCFullYear(), t.getUTCMonth() + 1]; };
  // the payment that already happened: this month's 10th if date >= 10th, else last month's.
  const [py, pm] = dd >= 10 ? [y, m] : monthStart(y, m - 1);
  const [ky, km] = monthStart(py, pm - 1); // that payment covered fees through the 15th of the month before it
  const covered = `${ky}-${String(km).padStart(2, '0')}-15`;
  const kaishiBi = addDays(covered, 1);
  const [sy, sm] = dd > 15 ? [y, m] : monthStart(y, m - 1);
  return { kaishiBi, nissu: daysBetween(kaishiBi, date), shimekiriBi: `${sy}-${String(sm).padStart(2, '0')}-15`, shiharaiBi: `${py}-${String(pm).padStart(2, '0')}-10` };
}

/**
 * payoff(date) = リボ残高 + 日割手数料（前日まで）+ 未払遅延損害金.
 * The fee is the balance × rate ÷ 365 × days, rounded down to the yen (第66条 sums daily amounts and then
 * floors; with a constant balance this equals one product). Inputs are placeholders supplied by the caller.
 */
export function payoff(x: { date: string; zandaka: number; nenritsu: number; miharaiChien?: number; kaishiBi?: string }) {
  const h = hiwariKaishi(x.date);
  const kaishiBi = x.kaishiBi ?? h.kaishiBi;
  const nissu = daysBetween(kaishiBi, x.date);
  const fee = Math.floor((Math.floor(x.zandaka / 100) * 100) * x.nenritsu / 100 * nissu / 365);
  return { date: x.date, kaishiBi, nissu, zandaka: x.zandaka, nenritsu: x.nenritsu, hiwariTesuryo: fee, miharaiChien: x.miharaiChien ?? 0, kansaiGaku: x.zandaka + fee + (x.miharaiChien ?? 0) };
}

/** The next 10th after a payment date: the first billing that charges the unbilled fee (fees after the next 15th go one month later). */
const nextPayment = (shiharaiBi: string) => { const [y, m] = shiharaiBi.split('-').map(Number); const t = new Date(Date.UTC(y, m, 10)); return t.toISOString().slice(0, 10); };

function stateFacts(): Fact[] {
  const out: Fact[] = [];
  const prov = { sourceUrl: 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/index_02.html', retrievedAt: RETRIEVED_AT, confidence: 0.8, jotai: 'hypothesis' };
  for (const [id, mei, setsu, jo] of JOUTAI) out.push(fact('Joutai', `joutai:${id}`, { joutaiId: `joutai:${id}`, meisho: mei, setsumei: setsu, kanrenJo: jo, ...prov }));
  for (const [a, b, trig, jo, r] of SENI) out.push(fact('Seni', `seni:${a}->${b}`, { seniId: `seni:${a}->${b}`, motoJoutaiId: `joutai:${a}`, sakiJoutaiId: `joutai:${b}`, trigger: trig, kanrenJo: jo, kisokuId: `kisoku:${r}`, ...prov }));
  for (const [id, mei, joken, koka, shiki, jo] of KISOKU) out.push(fact('Kisoku', `kisoku:${id}`, { kisokuId: `kisoku:${id}`, meisho: `${id} ${mei}`, joken, koka, shiki, kanrenJo: jo, kiyakuId: KIYAKU_2023, ...prov, confidence: 0.85, jotai: 'observed' }));
  const shiki = (kiyakuId: string, ribo: number, chien: number, kaishi: string | null, conf: number, jotai: string, src: string) =>
    out.push(fact('KansaiShiki', `${kiyakuId}:kansai`, { shikiId: `${kiyakuId}:kansai`, kiyakuId, riboNenritsu: ribo, chienNenritsu: chien, nissuKijun: 365,
      shiki: 'kansaiGaku = zandaka + FLOOR(zandaka × riboNenritsu ÷ 100 × nissu ÷ 365) + miharaiChien', hasu: '1円未満切捨て（残高は100円未満切捨て）', tekiyoKaishi: kaishi, sourceUrl: src, retrievedAt: RETRIEVED_AT, confidence: conf, jotai }));
  shiki(KIYAKU_2023, 15, 14.55, null, 0.9, 'observed', 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/index_02.html');
  shiki(KIYAKU_2026, 19.8, 14.4, '2027年2月請求分（2027年1月請求分までは18.00%。TesuryoRitsuRireki 参照）', 0.85, 'observed', 'https://www.cr.mufg.jp/member/rule/mufgcard/agreement.html');
  // HiwariKikan: every day from 2026-12-01 to 2027-03-31.
  for (let d = '2026-12-01'; d <= '2027-03-31'; d = addDays(d, 1)) {
    const h = hiwariKaishi(d);
    out.push(fact('HiwariKikan', `hiwari:${d}`, { hiwariId: `hiwari:${d}`, kijunBi: d, kaishiBi: h.kaishiBi, nissu: h.nissu, shimekiriBi: h.shimekiriBi, shiharaiBi: h.shiharaiBi, jikaiShiharaiBi: nextPayment(h.shiharaiBi), maeShiharaiZumi: true, ...prov, confidence: 0.8 }));
  }
  return out;
}

/** Every fact of dataset A. */
// ── Fee-rate history from the issuer's change notices ────────────────────────

export const KOKUCHI = {
  k2024: 'https://www.cr.mufg.jp/member/new/20241001_01.html',
  k2026: 'https://www.cr.mufg.jp/member/new/20260701_01.html',
};
const BUNKATSU_KAISU = [3, 5, 6, 10, 12, 15, 18, 20, 24];
/** [rate %, fee per 100 yen] for 3..24 payments, MUFGカード brand, by era. */
const BUNKATSU_ERA: { ritsu: [number, number][]; kaishi: string | null; shuryo: string | null; kiyakuId: string | null; src: string }[] = [
  { ritsu: [[12.25, 2.04], [13.5, 3.4], [13.75, 4.08], [14.5, 6.8], [14.75, 8.16], [15, 10.2], [15, 12.24], [15, 13.6], [15, 16.32]], kaishi: null, shuryo: '2025-04', kiyakuId: KIYAKU_2023, src: KOKUCHI.k2024 },
  { ritsu: [[14.75, 2.46], [16.25, 4.1], [16.75, 4.92], [17.5, 8.2], [17.75, 9.84], [17.75, 12.3], [18, 14.76], [18, 16.4], [18, 19.68]], kaishi: '2025-05', shuryo: '2026-12', kiyakuId: null, src: KOKUCHI.k2024 },
  { ritsu: [[16.25, 2.73], [18, 4.55], [18.5, 5.46], [19.5, 9.1], [19.5, 10.92], [19.75, 13.65], [19.75, 16.38], [19.75, 18.2], [19.75, 21.84]], kaishi: '2027-01', shuryo: null, kiyakuId: KIYAKU_2026, src: KOKUCHI.k2026 },
];
/** リボ rate eras: [brand, rate, first billing month, last billing month, kiyaku, notice, applies to existing balance, note, confidence]. */
const RIBO_ERA: [string, number, string | null, string | null, string | null, string, boolean, string, number][] = [
  ['mufg', 15, null, '2025-05', KIYAKU_2023, KOKUCHI.k2024, false, '2023年4月版規約の率。2025年4月16日以降に生じる手数料計算から18.00%', 0.95],
  ['mufg', 18, '2025-06', '2027-01', null, KOKUCHI.k2024, true, '2025年3月1日効力の改定規約（このオントロジーには未収録）。改定前の残高にも適用', 0.95],
  ['mufg', 19.8, '2027-02', null, KIYAKU_2026, KOKUCHI.k2026, true, '2026年10月30日効力。改定前のリボ残高にも19.80%を適用（18.00%の継続は手続きが必要で、以後は分割・リボ等が使えない）', 0.95],
  ['nicos', 18, '2025-05', '2026-11', null, KOKUCHI.k2024, true, 'NICOSカードブランド。効力発生日2025年4月1日', 0.9],
  ['nicos', 19.8, '2026-12', null, null, KOKUCHI.k2026, true, '適用開始の欄はロゴ画像で区別されており、11月6日利用分・12月請求分の列をNICOSカードと推定', 0.75],
];
const monthStart = (m: string | null) => (m ? `${m}-01` : null);
const monthEnd = (m: string | null) => { if (!m) return null; const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };

function rirekiFacts(): Fact[] {
  const out: Fact[] = [];
  const row = (id: string, x: Record<string, unknown>, src: string, conf: number, jotai = 'observed') =>
    out.push(fact('TesuryoRitsuRireki', id, { rirekiId: id, ...x, sourceUrl: src, retrievedAt: RETRIEVED_AT, confidence: conf, jotai }));
  for (const [burando, ritsu, kaishi, shuryo, kiyakuId, src, kizon, bikou, conf] of RIBO_ERA) {
    row(`ritsu-rireki:${burando}:ribo:${kaishi ?? 'mae'}`, { kiyakuId, burando, shiharaiHoshiki: 'ribo', kaisu: null, nenritsu: ritsu, hyakuEnAtari: null, kaishiSeikyuTsuki: kaishi, shuryoSeikyuTsuki: shuryo,
      kaishiBi: monthStart(kaishi) ?? '2023-04-01', shuryoBi: monthEnd(shuryo) ?? '9999-12-31', kizonZandakaTekiyo: kizon, kokuchiBi: src === KOKUCHI.k2024 ? '2024-10-01' : '2026-07-01', bikou }, src, conf, conf < 0.8 ? 'hypothesis' : 'observed');
  }
  for (const era of BUNKATSU_ERA) {
    era.ritsu.forEach(([ritsu, hyaku], i) => {
      const kaisu = BUNKATSU_KAISU[i];
      row(`ritsu-rireki:mufg:bunkatsu-${kaisu}:${era.kaishi ?? 'mae'}`, { kiyakuId: era.kiyakuId, burando: 'mufg', shiharaiHoshiki: 'bunkatsu', kaisu, nenritsu: ritsu, hyakuEnAtari: hyaku, kaishiSeikyuTsuki: era.kaishi, shuryoSeikyuTsuki: era.shuryo,
        kaishiBi: monthStart(era.kaishi) ?? '2023-04-01', shuryoBi: monthEnd(era.shuryo) ?? '9999-12-31', kizonZandakaTekiyo: false, kokuchiBi: era.src === KOKUCHI.k2024 ? '2024-10-01' : '2026-07-01',
        bikou: era.kaishi === '2027-01' ? '2026年11月16日利用分から' : era.kaishi === '2025-05' ? '2025年3月16日利用分から' : null }, era.src, 0.95);
    });
  }
  return out;
}

export function riboKiyakuFacts(data = loadKiyakuData()): Fact[] {
  const [k23, k26] = data;
  const out = [...kiyakuFacts(k23, k26), ...kiyakuFacts(k26, k23), ...betsuhyoFacts(), ...chienFacts(), ...kuriageFacts(), ...stateFacts(), ...rirekiFacts()];
  out.push(...jokenFacts(new Set(out.map((f) => f.id))));
  return out;
}
