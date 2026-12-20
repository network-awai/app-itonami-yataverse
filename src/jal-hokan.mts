// JAL gaps filled from public documents (codex:mufg-jal-ontology-sql, follow-up to PR #427).
//
// jal.co.jp, jal.com and press.jal.co.jp still answered a plain GET with HTTP 403 on 2026-12-17, robots.txt
// included. They were not worked around. This module reads instead:
//   - EDINET: 日本航空 有価証券報告書 第76期 (S100W1KL, filed 2025-06-23): subsidiaries, ownership and the fleet
//     held by each company on 2025-03-31.
//   - TDnet (jpx.co.jp): 2026年3月期 決算短信 for the FY2025 consolidated figures.
//   - e-Gov 法令API: 航空法 (昭和27年法律第231号) 第105-107条, the legal basis of fares and 運送約款.
//   - ja.wikipedia: the route lists of the group carriers (revision ids in REVID of jal-zentai.mts).
//   - mile-tokutoku.com: a third-party chart of JMB accrual rates per international booking class (hypothesis).
//   - Search-engine excerpts of blocked jal.co.jp pages: only for facts that are otherwise unobtainable, marked
//     hypothesis with confidence 0.5 and the jal.co.jp URL as the page they describe.
import fs from 'node:fs';
import path from 'node:path';
import { fact, type Fact } from './ribo-jal.mts';
import { DATA_DIR, RETRIEVED_AT } from './ribo-kiyaku.mts';

export const HOKAN_SRC = {
  edinet: 'https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100W1KL.pdf',
  tanshin2026: 'https://www2.jpx.co.jp/disc/92010/081220260430514545_tse-acedifsm-92010-20260430392010-ixbrl.htm',
  kokuHo: 'https://laws.e-gov.go.jp/law/327AC0000000231',
  kokuHoApi: 'https://laws.e-gov.go.jp/api/2/law_data/327AC0000000231',
  tokutoku: 'https://www.mile-tokutoku.com/earn/JL_JL.htm',
  prtimesJalPay: 'https://prtimes.jp/main/html/rd/p/000000009.000188664.html',
  yakkanDom: 'https://www.jal.co.jp/jp/ja/dom/yakkan/',
  yakkanInt: 'https://www.jal.co.jp/jp/ja/inter/conditions/',
  loungeHnd: 'https://www.jal.co.jp/jp/ja/dom/service/lounge/hnd/sakura.html',
  loungeHndDia: 'https://www.jal.co.jp/jp/ja/dom/service/lounge/hnd/diamond.html',
  loungeNrt: 'https://www.jal.co.jp/jp/ja/inter/service/lounge/nrt/',
  wiki: (t: string) => `https://ja.wikipedia.org/wiki/${encodeURIComponent(t)}`,
};

const P = (url: string, confidence: number, jotai = 'observed') => ({ sourceUrl: url, retrievedAt: RETRIEVED_AT, confidence, jotai });

/** 関係会社の状況 (有価証券報告書 第76期, 2025-03-31): voting ratio (direct + indirect) and segment. */
export const KANKEI: Record<string, { hiritsu: number; segumento: string; bikou?: string }> = {
  'j-air': { hiritsu: 100, segumento: 'フルサービスキャリア事業' },
  'japan-air-commuter': { hiritsu: 60, segumento: 'フルサービスキャリア事業' },
  'hokkaido-air-system': { hiritsu: 57.4, segumento: 'フルサービスキャリア事業' },
  'japan-transocean-air': { hiritsu: 72.8, segumento: 'フルサービスキャリア事業' },
  'ryukyu-air-commuter': { hiritsu: 74.5, segumento: 'フルサービスキャリア事業', bikou: '間接所有74.5%（日本トランスオーシャン航空経由）' },
  'zipair-tokyo': { hiritsu: 100, segumento: 'LCC事業' },
  'spring-japan': { hiritsu: 66.7, segumento: 'LCC事業' },
  'jetstar-japan': { hiritsu: 50, segumento: 'LCC事業', bikou: '持分法適用会社（有価証券報告書 第76期で確認）' },
  jalux: { hiritsu: 69.7, segumento: 'マイル／金融・コマース事業', bikou: '連結子会社（直接21.6%・間接48.1%）' },
  jalcard: { hiritsu: 50.6, segumento: 'マイル／金融・コマース事業', bikou: '連結子会社。JALカード等業務委託' },
  'jal-mileage-bank': { hiritsu: 100, segumento: 'マイル／金融・コマース事業' },
  jalpak: { hiritsu: 97.8, segumento: 'その他', bikou: '直接96.9%・間接0.9%。航空座席の販売等' },
  'jal-payment-port': { hiritsu: 84.9, segumento: 'マイル／金融・コマース事業', bikou: '直接16.5%・間接68.5%。資本金390百万円。マイルの販売' },
  'jal-sbi-fintech': { hiritsu: 51, segumento: 'マイル／金融・コマース事業', bikou: '資本金45百万円' },
  'loyalty-marketing': { hiritsu: 15, segumento: 'その他', bikou: '関連会社（20%未満だが実質的な影響力）。マイルの販売及びポイントの購入' },
};

/** Companies added by this follow-up, in the jal-zentai Jigyosha shape. */
export const HOKAN_JIGYOSHA = [
  { id: 'jal-payment-port', meisho: 'JALペイメント・ポート株式会社', shubetsu: 'kessai', oya: 'japan-airlines', honsha: '東京都品川区', shihonkin: '3億9000万円（2025-03）', group: true, bikou: 'JAL Pay（旧JAL Global WALLET、Mastercardプリペイド）の運営会社。2018年にJALとSBIグループの共同フィンテック事業として受付開始', src: HOKAN_SRC.edinet },
  { id: 'jal-sbi-fintech', meisho: 'JAL SBI フィンテック株式会社', shubetsu: 'kinyu', oya: 'japan-airlines', honsha: '東京都品川区', shihonkin: '4500万円（2025-03）', group: true, bikou: 'JALとSBIグループの合弁（JAL 51.0%）', src: HOKAN_SRC.edinet },
  { id: 'loyalty-marketing', meisho: '株式会社ロイヤリティマーケティング', shubetsu: 'point', honsha: '東京都渋谷区', shihonkin: '23億8100万円（2025-03）', group: false, bikou: 'Ponta運営。JAL持分15.0%の関連会社', src: HOKAN_SRC.edinet },
];

/** 主要な設備の状況 (1) 航空機, 2025-03-31: [jigyosha, kishu, owned, leased, seats]. */
const KITAI: [string, string, number, number, string][] = [
  ['japan-airlines', 'エアバスA350型', 18, 5, '239席〜391席'],
  ['japan-airlines', 'ボーイング777型', 12, 0, '244席'],
  ['japan-airlines', 'ボーイング787型', 50, 3, '186席〜291席'],
  ['japan-airlines', 'ボーイング767型', 24, 0, '199席〜261席'],
  ['japan-airlines', 'ボーイング737型', 36, 7, '144席〜165席'],
  ['japan-airlines', 'エンブラエルERJ170/190型', 32, 0, '76席〜95席'],
  ['japan-airlines', 'その他（貨物機、予備原動機、予備部品）', 3, 3, '-'],
  ['japan-air-commuter', 'ATR42-600/72-600型', 10, 1, '48席〜70席'],
  ['hokkaido-air-system', 'ATR42-600型', 4, 0, '48席'],
  ['japan-transocean-air', 'ボーイング737型', 13, 0, '165席'],
  ['ryukyu-air-commuter', 'デ・ハビランドDHC-8-400CC型', 5, 0, '50席'],
  ['spring-japan', 'ボーイング737型', 0, 6, '189席'],
];

/**
 * Group-carrier routes from ja.wikipedia (airline ICAO, as-of, origin IATA, destinations).
 * `*` = seasonal; `+` = ANA codeshare (JAC). JAL mainline destinations are in Shuko (jal-shuko.json).
 */
export const KORO: { icao: string; wiki: string; jiten: string; from: string; to: string[] }[] = [
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'ITM', to: ['TJH', 'KUM'] },
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'FUK', to: ['IZO', 'KOJ', 'KUM+'] },
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'IZO', to: ['OKI'] },
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'KOJ', to: ['MYJ', 'TNE+', 'KUM+', 'KKX+', 'ASJ+', 'TKN+', 'OKE+', 'RNJ+'] },
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'ASJ', to: ['KKX+', 'TKN+', 'RNJ+'] },
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'TKN', to: ['OKE+'] },
  { icao: 'JAC', wiki: '日本エアコミューター', jiten: '2022年', from: 'OKA', to: ['ASJ+', 'OKE+', 'RNJ'] },
  { icao: 'NTH', wiki: '北海道エアシステム', jiten: '2023-10-29', from: 'OKD', to: ['RIS', 'MMB', 'SHB', 'KUH', 'HKD', 'OIR*', 'MSJ', 'AXT'] },
  { icao: 'NTH', wiki: '北海道エアシステム', jiten: '2023-10-29', from: 'HKD', to: ['OIR'] },
  { icao: 'JTA', wiki: '日本トランスオーシャン航空', jiten: '2026年', from: 'OKA', to: ['HND*', 'KMQ', 'NGO', 'ITM', 'KIX', 'OKJ', 'FUK', 'UEO', 'MMY', 'ISG', 'TPE'] },
  { icao: 'JTA', wiki: '日本トランスオーシャン航空', jiten: '2026年', from: 'MMY', to: ['HND', 'KIX'] },
  { icao: 'JTA', wiki: '日本トランスオーシャン航空', jiten: '2026年', from: 'ISG', to: ['HND', 'KIX'] },
  { icao: 'JTA', wiki: '日本トランスオーシャン航空', jiten: '2026年', from: 'UEO', to: ['HND*'] },
  { icao: 'JTA', wiki: '日本トランスオーシャン航空', jiten: '2026年', from: 'HND', to: ['KMQ', 'OKJ'] },
  { icao: 'RAC', wiki: '琉球エアーコミューター', jiten: '2022-07', from: 'OKA', to: ['RNJ', 'UEO', 'KTD', 'MMD', 'MMY', 'ISG', 'OGN'] },
  { icao: 'RAC', wiki: '琉球エアーコミューター', jiten: '2022-07', from: 'MMD', to: ['KTD'] },
  { icao: 'RAC', wiki: '琉球エアーコミューター', jiten: '2022-07', from: 'MMY', to: ['TRA', 'ISG'] },
  { icao: 'RAC', wiki: '琉球エアーコミューター', jiten: '2022-07', from: 'ISG', to: ['OGN'] },
  { icao: 'JAR', wiki: 'ジェイエア', jiten: '2026年', from: 'HND', to: ['OBO', 'AOJ', 'MSJ', 'AXT', 'GAJ', 'UBJ', 'KMI'] },
  { icao: 'JAR', wiki: 'ジェイエア', jiten: '2026年', from: 'ITM', to: ['CTS', 'HKD', 'OBO', 'MMB', 'AOJ', 'MSJ', 'AXT', 'HNA', 'GAJ', 'SDJ', 'KIJ', 'MMJ*', 'IZO', 'OKI', 'MYJ', 'FUK', 'NGS', 'OIT', 'KMJ', 'KMI', 'KOJ', 'TNE*', 'TKN*'] },
  { icao: 'JAR', wiki: 'ジェイエア', jiten: '2026年', from: 'FUK', to: ['TKS', 'KCZ', 'MYJ', 'KMI', 'ASJ'] },
  { icao: 'JAR', wiki: 'ジェイエア', jiten: '2026年', from: 'CTS', to: ['MMB', 'AOJ', 'HNA', 'SDJ'] },
  { icao: 'JAR', wiki: 'ジェイエア', jiten: '2026年', from: 'KOJ', to: ['ASJ', 'TKN'] },
];

/** Every airport IATA code the routes use (kaiseki resolves them to OurAirports idents). */
export function koroIata(): string[] {
  const set = new Set<string>();
  for (const r of KORO) { set.add(r.from); for (const t of r.to) set.add(t.replace(/[*+]/g, '')); }
  return [...set].sort();
}

/** International booking classes and JMB accrual (third-party chart; hypothesis). */
const YOYAKU: [kurasu: string, kyabin: string, ritsu: number, bikou: string | null][] = [
  ['F', 'first', 150, null], ['A', 'first', 150, null],
  ['J', 'business', 125, null], ['C', 'business', 125, null], ['D', 'business', 125, null], ['X', 'business', 125, null], ['I', 'business', 70, 'パッケージツアーで多い予約クラス'],
  ['W', 'premium', 100, null], ['E', 'premium', 100, null],
  ['Y', 'economy', 100, null], ['B', 'economy', 100, null], ['H', 'economy', 70, null], ['K', 'economy', 70, null], ['M', 'economy', 70, null],
  ['L', 'economy', 50, null], ['V', 'economy', 50, null], ['S', 'economy', 50, 'Economy Saverの最安クラス'], ['O', 'economy', 50, null], ['R', 'economy', 50, null],
  ['G', 'economy', 50, '目次に無く区分は推定'], ['N', 'economy', 30, 'パッケージツアーで多い予約クラス'], ['Q', 'economy', 30, 'Special Saverに相当'],
];

/** 航空法 第105-107条 (e-Gov, 令和7年6月6日公布の改正まで反映). Excerpts <= 125 chars. */
const KOKU_HO: [jo: string, midashi: string, bassui: string, yoshi: string][] = [
  ['105', '運賃及び料金', '本邦航空運送事業者は、旅客及び貨物（国際航空運送事業に係る郵便物を除く。第三項において同じ。）の運賃及び料金を定め、あらかじめ、国土交通大臣に届け出なければならない。', '運賃・料金は事前に国土交通大臣へ届出。不当な運賃には変更命令'],
  ['106', '運送約款の認可', '本邦航空運送事業者は、運送約款を定め、国土交通大臣の認可を受けなければならない。これを変更しようとするときも同様である。', '運送約款は国土交通大臣の認可制（変更も同じ）。公衆の正当な利益を害さないこと等が基準'],
  ['107', '運賃及び料金等の掲示等', '本邦航空運送事業者は、運賃及び料金並びに運送約款について、営業所その他の事業所において公衆に見やすいように掲示するとともに…', '運賃・料金・運送約款を営業所に掲示し、インターネットでも公開する義務'],
];
export const kokuHoJoId = (jo: string) => `horei:327AC0000000231:jo${jo}`;

type Kuko = { ident: string; iata: string; icao: string | null; namae: string; shubetsu: string; kuni: string; toshi: string; ido: number; keido: number };

/** Load the OurAirports rows for route airports (ontology/ribo-jal/jal-kuko-hokan.json, written by kaiseki). */
export function kukoHokan(dir = DATA_DIR): Kuko[] {
  const p = path.join(dir, 'jal-kuko-hokan.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : [];
}

/**
 * Facts for the new types. `kukoIdent` maps an IATA code to the Kuko key already emitted by jal-zentai, and
 * `emitKuko` adds the airports not served by JAL mainline.
 */
export function jalHokanFacts(kukoByIata: Map<string, string>, dir = DATA_DIR): Fact[] {
  const out: Fact[] = [];
  // Airports used only by group-carrier routes.
  for (const k of kukoHokan(dir)) {
    if (kukoByIata.has(k.iata)) continue;
    kukoByIata.set(k.iata, k.ident);
    out.push(fact('Kuko', `kuko:${k.ident}`, { kukoId: `kuko:${k.ident}`, iataCode: k.iata, icaoCode: k.icao, namae: k.namae, shubetsu: k.shubetsu, kuni: k.kuni, toshi: k.toshi, ido: k.ido, keido: k.keido, ...P('https://davidmegginson.github.io/ourairports-data/airports.csv', 0.9) }));
  }

  // Fleet by company (EDINET).
  for (const [jig, kishu, kisu, lease, seki] of KITAI) {
    const id = `kitai-hoyu:${jig}:${kishu.replace(/[\s（）、/]+/g, '-')}:2025-03-31`;
    out.push(fact('KitaiHoyu', id, { kitaiHoyuId: id, jigyoshaId: `jigyosha:${jig}`, kishuMei: kishu, kisu, leaseKisu: lease, zasekiSu: seki, segumento: KANKEI[jig]?.segumento ?? (jig === 'japan-airlines' ? 'フルサービスキャリア事業' : null), kijunBi: '2025-03-31', ...P(HOKAN_SRC.edinet, 0.95) }));
  }

  // Routes.
  const seen = new Set<string>();
  for (const r of KORO) {
    for (const raw of r.to) {
      const to = raw.replace(/[*+]/g, '');
      const id = `koro:${r.icao}:${r.from}-${to}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const a = kukoByIata.get(r.from), b = kukoByIata.get(to);
      out.push(fact('Koro', id, {
        koroId: id, kokugaishaId: `kokugaisha:${r.icao}`, shuppatsuKukoId: a ? `kuko:${a}` : null, tochakuKukoId: b ? `kuko:${b}` : null, shuppatsuIata: r.from, tochakuIata: to,
        kokusai: to === 'TPE', kisetsu: raw.includes('*'), codeshare: raw.includes('+') ? 'ANA' : null, kijunJiten: r.jiten,
        bikou: r.icao === 'JTA' && to === 'TPE' ? '2026-02-03 就航。JTA初の国際定期便' : null, ...P(HOKAN_SRC.wiki(r.wiki), 0.7),
      }));
    }
  }

  // Booking classes (international, JL).
  const cab: Record<string, string> = { first: 'kurasu:JAL:int:first', business: 'kurasu:JAL:int:business', premium: 'kurasu:JAL:int:premium', economy: 'kurasu:JAL:int:economy' };
  for (const [k, kyabin, ritsu, bikou] of YOYAKU) {
    const id = `yoyaku-kurasu:JAL:int:${k}`;
    out.push(fact('YoyakuKurasu', id, { yoyakuKurasuId: id, kokugaishaId: 'kokugaisha:JAL', kurasu: k, kyabin, kurasuId: cab[kyabin], jmbSekisanRitsu: ritsu, kubun: 'kokusai', bikou: [bikou, '第三者サイトの一覧。JALの一次資料（jmb/earn）は403で未確認'].filter(Boolean).join(' / '), ...P(HOKAN_SRC.tokutoku, 0.5, 'hypothesis') }));
  }

  // 航空法 and the 運送約款.
  for (const [jo, midashi, bassui, yoshi] of KOKU_HO) {
    out.push(fact('HoreiKonkyo', kokuHoJoId(jo), { horeiJoId: kokuHoJoId(jo), horeiId: 'horei:327AC0000000231', horeiMeisho: '航空法', jo, midashi, bassui, yoshi, eGovUrl: HOKAN_SRC.kokuHo, kaiseiBi: '2025-06-06', ...P(HOKAN_SRC.kokuHoApi, 0.95) }));
  }
  const yakkan: [string, string, string, string, string, number, string][] = [
    ['jal-group-kokunai-ryokaku', '日本航空・ジェイエア・日本エアコミューター・北海道エアシステム・日本トランスオーシャン航空共通国内旅客運送約款', 'kokunai-ryokaku',
      '日本航空, ジェイエア, 日本エアコミューター, 北海道エアシステム, 日本トランスオーシャン航空', '令和6年3月26日版 / 令和8年1月30日版 / 令和8年4月1日版', 0.5,
      'JTA便名かつJTA運航便には日本トランスオーシャン航空の国内旅客運送約款を適用（検索エンジン抜粋）。本文の条項はjal.co.jpが403のため未取得'],
    ['jta-kokunai-ryokaku', '日本トランスオーシャン航空株式会社 国内旅客運送約款', 'kokunai-ryokaku', '日本トランスオーシャン航空', '不明', 0.4, 'JTA便名かつJTA運航便に適用（検索エンジン抜粋）。本文未取得'],
    ['jal-kokusai-ryokaku', '日本航空 国際旅客運送約款', 'kokusai-ryokaku', '日本航空', '不明', 0.4, '国際線の運送約款。本文はjal.co.jpが403のため未取得'],
  ];
  for (const [id, mei, kubun, taisho, han, conf, bikou] of yakkan) {
    out.push(fact('Yakkan', `yakkan:${id}`, { yakkanId: `yakkan:${id}`, meisho: mei, kubun, tekiyoJigyosha: taisho, hanIchiran: han, konkyoHoreiJoId: kokuHoJoId('106'), keijiHoreiJoId: kokuHoJoId('107'), honbunShutoku: 'blocked-403', bikou, ...P(id === 'jal-kokusai-ryokaku' ? HOKAN_SRC.yakkanInt : HOKAN_SRC.yakkanDom, conf, 'hypothesis') }));
  }
  return out;
}

/** Lounge rows from search-engine excerpts of the blocked jal.co.jp lounge pages (hypothesis). */
export function raunjiHokan(kukoByIata: Map<string, string>): Fact[] {
  const r = (id: string, mei: string, kubun: string, taisho: string, iata: string, basho: string, seki: string | null, ryokin: string | null, jikan: string | null, src: string) =>
    fact('Raunji', `raunji:${id}`, { raunjiId: `raunji:${id}`, meisho: mei, kubun, taisho, kukoId: kukoByIata.has(iata) ? `kuko:${kukoByIata.get(iata)}` : null, basho, zasekiSu: seki, ryokin, eigyoJikan: jikan, ...P(src, 0.5, 'hypothesis') });
  return [
    r('hnd-t1-sakura', 'サクララウンジ（羽田空港 第1ターミナル）', 'kokunai', 'JAL運航便の利用者は有料（1人3,000円）でも入室可', 'HND', '第1ターミナル 南ウイング3階・北ウイング3階', '南約350席・北約390席', '3,000円', '5:15〜最終便出発', HOKAN_SRC.loungeHnd),
    r('hnd-t1-diamond-premier', 'ダイヤモンド・プレミアラウンジ（羽田空港 第1ターミナル）', 'kokunai', '国内線ファーストクラス当日搭乗、JMBダイヤモンド・JGCプレミア、ワンワールド・エメラルド。同行者1名可', 'HND', '第1ターミナル', null, null, null, HOKAN_SRC.loungeHndDia),
    r('nrt-t2-first-class', 'JALファーストクラスラウンジ（成田空港 第2ターミナル）', 'kokusai', 'ファーストクラス、JGCプレミア・JMBダイヤモンド等', 'NRT', '第2ターミナル本館4階', null, null, '7:30〜22:00', HOKAN_SRC.loungeNrt),
    r('nrt-t2-sakura', 'サクララウンジ（成田空港 第2ターミナル）', 'kokusai', 'ビジネスクラス、JGC・サファイア以上等', 'NRT', '第2ターミナル本館3階', null, null, '7:30〜22:00（国内線ページは別の時間を記載）', HOKAN_SRC.loungeNrt),
  ];
}
