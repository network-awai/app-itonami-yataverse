// MUFGカード リボ規約 and JAL group ontology in Yataverse Ontology SQL (codex:mufg-jal-ontology-sql).
//
// Same pattern as src/fleet-fs.mts (#423): ObjectTypes with every declared property present on every
// fact, pinned as one yataverse.ontology.snapshot/v1 (5 DAG-CBOR blocks), kept in a local
// content-addressed store, published to the Yataverse bytes plane (Backblaze B2 behind
// https://yataverse.com, never R2), and queried read-only with the Ontology SQL engine, locally or
// live at POST https://yataverse.com/ontology/sql {cid, query}.
//
// Both datasets share one snapshot so a query can join JALカード to 三菱UFJニコス and its リボ規約.
// Keys follow the shared 金融・法律 ontology (codex:kinyu-horitsu-ontology-sql): Jigyosha
// `jigyosha:<slug>`, Kiyaku `kiyaku:<jigyosha>:<kiyaku>:<YYYY-MM>`, KiyakuJo `<kiyakuId>:jo<N>[:ko<M>[:go<K>]]`;
// and the travel collector (network-awai-apex ontology/domains/travel-collector.kotoba): Kuko keyed by
// the OurAirports ident, Kokugaisha by IATA/ICAO designator, Koro `<airline>:<from>-<to>`.
//
// Every fact carries sourceUrl, retrievedAt, confidence (0..1) and jotai (observed | hypothesis |
// conflict). No personal data: no contract numbers, balances or bank details of any card holder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODEC_DAG_CBOR, cidFor, verifyBlock } from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql } from './ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const CONNECTOR = 'ribo-jal';
export const MANIFEST_SCHEMA = 'yataverse.ribo-jal.manifest/v1';
export const SNAPSHOT_ID = 'ribo-jal';
export const LIVE_URL = 'https://yataverse.com';

const s = 'string', l = 'long', d = 'double', b = 'boolean';
const PROV = { sourceUrl: s, retrievedAt: s, confidence: d, jotai: s } as const;

type Attr = Record<string, string>;
export interface ObjectTypeDef { id: string; name: string; meaning: string; titleProperty: string; attributes: Attr }

const ot = (id: string, name: string, meaning: string, titleProperty: string, attributes: Attr): ObjectTypeDef =>
  ({ id, name, meaning, titleProperty, attributes: { ...attributes, ...PROV } });

/** ObjectTypes. Primary key is always the fact id `<Type>:<key>`; the key is also kept in the first property. */
export const OBJECT_TYPES: ObjectTypeDef[] = [
  // Shared
  ot('Jigyosha', '事業者', 'A company: card issuer, airline, travel or finance company of the JAL group.', 'meisho',
    { jigyoshaId: s, meisho: s, eiMeisho: s, shubetsu: s, oyaJigyoshaId: s, shusshiHiritsu: d, honsha: s, setsuritsu: s, shihonkin: s, jugyoinSu: s, iataCode: s, icaoCode: s, yobidashiFugo: s, domei: s, kikiSu: l, jalGroup: b, bikou: s }),
  ot('Shutten', '出典', 'A public source page with its fetch status.', 'url',
    { shuttenId: s, url: s, hyodai: s, kubun: s, status: s, revid: s, bikou: s }),
  // A. MUFGカード個人会員規約
  ot('Kiyaku', '規約', 'One version (版) of a card member agreement.', 'meisho',
    { kiyakuId: s, jigyoshaId: s, meisho: s, han: s, kaiteiBi: s, genko: b, maeKiyakuId: s, joSu: l, koSu: l, goSu: l, htmlSha256: s }),
  ot('KiyakuJo', '規約条項', 'An article (条), paragraph (項) or item (号) of a Kiyaku: excerpt, paraphrase, numbers.', 'kiyakuJoId',
    { kiyakuJoId: s, kiyakuId: s, level: s, jo: l, ko: l, go: l, oyaId: s, midashi: s, hen: s, sho: s, setsu: s, bassui: s, yoshi: s, yoshiShubetsu: s, bunrui: s, ritsu: s, suchi: s, riboKanren: b, kaiteiSa: s, textHash: s, han: s }),
  ot('Betsuhyo', '別表', 'An annexed table of a Kiyaku.', 'midashi',
    { betsuhyoId: s, kiyakuId: s, ban: l, midashi: s, kanrenJo: s, naiyo: s, gazoUrl: s, shutokuHoho: s }),
  ot('RiboKosu', 'リボ支払コース', 'A revolving payment method and course (別表).', 'kosuMei',
    { kosuId: s, kiyakuId: s, hoshiki: s, kosuMei: s, betsuhyoId: s, kanrenJo: s, gentei: b, bikou: s }),
  ot('RiboKosuDan', 'リボ支払コース段階', 'One balance tier of a RiboKosu: monthly amount for a balance range.', 'danId',
    { danId: s, kosuId: s, zandakaKagen: l, zandakaJogen: l, shiharaiGaku: l, kasanTani: l, kasanGaku: l, tesuryoKomi: b }),
  ot('Tesuryo', '手数料率', 'A shopping fee rate by payment method and number of payments (第63条, 別表).', 'tesuryoId',
    { tesuryoId: s, kiyakuId: s, shiharaiHoshiki: s, kaisu: l, kikanTsuki: s, jisshitsuNenritsu: d, hyakuEnAtari: d, kanrenJo: s, keisanShiki: s, tekiyoKaishi: s }),
  ot('TesuryoRitsuRireki', '手数料率履歴', 'A shopping fee rate in force for a billing period, from the issuer\'s public change notices.', 'rirekiId',
    { rirekiId: s, kiyakuId: s, burando: s, shiharaiHoshiki: s, kaisu: l, nenritsu: d, hyakuEnAtari: d, kaishiSeikyuTsuki: s, shuryoSeikyuTsuki: s, kaishiBi: s, shuryoBi: s, kizonZandakaTekiyo: b, kokuchiBi: s, bikou: s }),
  ot('ChienSongaikin', '遅延損害金', 'Late damages by debt type and payment method (第112条).', 'chienId',
    { chienId: s, kiyakuId: s, kiyakuJoId: s, jokyo: s, go: l, saimuShurui: s, shiharaiHoshiki: s, nenritsu: d, shoteiRitsu: b, shiki: s }),
  ot('KuriageHensai', '繰上返済経路', 'A way to repay revolving balance before the due date: kubun x channel x method.', 'kuriageId',
    { kuriageId: s, peji: s, burando: s, kubun: s, channel: s, hoho: s, tani: s, joken: s, kanrenJo: s }),
  ot('Mujun', '矛盾', 'A flagged conflict between two public pages (MUFGカード vs NICOSカード).', 'topic',
    { mujunId: s, topic: s, mufgSetsumei: s, nicosSetsumei: s, juyodo: s, kanrenJo: s }),
  ot('Jutou', '充当', 'Allocation of insufficient payments (第119条).', 'jokenId',
    { jokenId: s, kiyakuId: s, kiyakuJoId: s, jiyu: s, koka: s, saikoku: b }),
  ot('KigenSoshitsu', '期限の利益の喪失', 'Acceleration events (第118条).', 'jokenId',
    { jokenId: s, kiyakuId: s, kiyakuJoId: s, jiyu: s, koka: s, saikoku: b }),
  ot('RiyouTeishi', 'カード等の利用の停止', 'Suspension events (第128条).', 'jokenId',
    { jokenId: s, kiyakuId: s, kiyakuJoId: s, jiyu: s, koka: s, saikoku: b }),
  ot('ShikakuTorikeshi', '会員資格の取消', 'Cancellation events (第127条).', 'jokenId',
    { jokenId: s, kiyakuId: s, kiyakuJoId: s, jiyu: s, koka: s, saikoku: b }),
  ot('KozaFurikaeIgai', '口座振替によらない支払', 'Payment other than direct debit (第111条).', 'jokenId',
    { jokenId: s, kiyakuId: s, kiyakuJoId: s, jiyu: s, koka: s, saikoku: b }),
  ot('Joutai', '状態', 'State of a revolving account in the model: Normal, Notified, Overdue, Accelerated, Paid.', 'meisho',
    { joutaiId: s, meisho: s, setsumei: s, kanrenJo: s }),
  ot('Seni', '状態遷移', 'Transition between two Joutai with its trigger and governing article.', 'seniId',
    { seniId: s, motoJoutaiId: s, sakiJoutaiId: s, trigger: s, kanrenJo: s, kisokuId: s }),
  ot('Kisoku', '規則', 'Rules R1-R5 derived from the articles.', 'meisho',
    { kisokuId: s, meisho: s, joken: s, koka: s, shiki: s, kanrenJo: s, kiyakuId: s }),
  ot('KansaiShiki', '完済額の式', 'payoff(date) = リボ残高 + 日割手数料(前日まで) + 未払遅延損害金, per Kiyaku.', 'shikiId',
    { shikiId: s, kiyakuId: s, riboNenritsu: d, chienNenritsu: d, nissuKijun: l, shiki: s, hasu: s, tekiyoKaishi: s }),
  ot('HiwariKikan', '日割期間', 'For a reference date: first day of unbilled fee accrual and the day count through the day before.', 'hiwariId',
    { hiwariId: s, kijunBi: s, kaishiBi: s, nissu: l, shimekiriBi: s, shiharaiBi: s, jikaiShiharaiBi: s, maeShiharaiZumi: b }),
  // B. JAL group
  ot('Kokugaisha', '航空会社', 'An airline (travel-collector Kokugaisha), keyed by IATA or ICAO designator.', 'namae',
    { kokugaishaId: s, jigyoshaId: s, iataCode: s, icaoCode: s, namae: s, yobidashiFugo: s, kuni: s, katsudoChu: b, domei: s, domeiKubun: s }),
  ot('Kuko', '空港', 'An airport (travel-collector Kuko), keyed by OurAirports ident.', 'namae',
    { kukoId: s, iataCode: s, icaoCode: s, namae: s, shubetsu: s, kuni: s, toshi: s, ido: d, keido: d }),
  ot('Shuko', '就航', 'An airport in the JAL (mainline) network with its status.', 'shukoId',
    { shukoId: s, kokugaishaId: s, kukoId: s, kuni: s, toshi: s, kubun: s, jotaiMei: s, kokusai: b }),
  ot('Kishu', '機材', 'Fleet by aircraft type and configuration.', 'kishuMei',
    { kishuId: s, kokugaishaId: s, kishuMei: s, zaiseki: l, chumon: l, first: l, business: l, premium: l, economy: l, gokei: l, haichi: s, bikou: s, kijunBi: s }),
  ot('Domei', '提携', 'Alliance membership, codeshare or mileage partnership.', 'domeiId',
    { domeiId: s, kokugaishaId: s, aiteMei: s, kubun: s, bikou: s }),
  ot('ZasekiKurasu', '座席クラス', 'Cabin class, domestic or international.', 'meisho',
    { kurasuId: s, kokugaishaId: s, meisho: s, kubun: s, setsumei: s }),
  ot('MileJoutai', 'マイル上級会員', 'JMB FLY ON / Life Status / JGC tier with qualification thresholds.', 'meisho',
    { joutaiId: s, puroguramu: s, meisho: s, junjo: l, flyOnPoint: l, joseiKaisu: l, jalGroupWariai: s, oneworld: s, tokuten: s }),
  ot('MileKisoku', 'マイル規則', 'Mileage rules: accrual, expiry, partners.', 'kisokuId',
    { kisokuId: s, wadai: s, naiyo: s, suchi: s }),
  ot('JalKado', 'JALカード', 'A JALカード product: brand, grade, issuing partner (提携発行会社), fees and mile rates.', 'meisho',
    { kadoId: s, meisho: s, burando: s, guredo: s, hakkoshaId: s, hakkoshaMei: s, nenkaihi: l, kazokuNenkaihi: l, zeiKubun: s, nenkaihiZeikomi: l, kazokuZeikomi: l, shonendoMuryo: b, nyukaiBonus: l, maitoshiBonus: l, tojoBonusRitsu: l, mileRitsu: s, smpJido: b, kiyakuId: s, bikou: s }),
  ot('Raunji', 'ラウンジ', 'JAL lounge brand and eligibility.', 'meisho',
    { raunjiId: s, meisho: s, kubun: s, taisho: s, kukoId: s, basho: s, zasekiSu: s, ryokin: s, eigyoJikan: s }),
  ot('Zaimu', '財務指標', 'A figure from public filings as summarised by a secondary source (IR / 決算).', 'zaimuId',
    { zaimuId: s, jigyoshaId: s, kessanKi: s, komoku: s, renketsu: b, kingaku: l, tani: s, bikou: s }),
  ot('Teikei', '提携サービス', 'Partner services (hotels, car rental, payment) related to JAL miles.', 'meisho',
    { teikeiId: s, meisho: s, kubun: s, jigyoshaId: s, naiyo: s }),
  ot('KitaiHoyu', '機体保有', 'Aircraft held by one group company on a date, from the 有価証券報告書 (owned and leased counts).', 'kishuMei',
    { kitaiHoyuId: s, jigyoshaId: s, kishuMei: s, kisu: l, leaseKisu: l, zasekiSu: s, segumento: s, kijunBi: s }),
  ot('Koro', '路線', 'A scheduled route of a group carrier (travel-collector Koro, `<airline>:<from>-<to>`).', 'koroId',
    { koroId: s, kokugaishaId: s, shuppatsuKukoId: s, tochakuKukoId: s, shuppatsuIata: s, tochakuIata: s, kokusai: b, kisetsu: b, codeshare: s, kijunJiten: s, bikou: s }),
  ot('YoyakuKurasu', '予約クラス', 'A booking class of an airline with its cabin and JMB accrual rate.', 'kurasu',
    { yoyakuKurasuId: s, kokugaishaId: s, kurasu: s, kyabin: s, kurasuId: s, jmbSekisanRitsu: l, kubun: s, bikou: s }),
  ot('Yakkan', '運送約款', 'A conditions-of-carriage document (運送約款): who it binds, versions and its legal basis.', 'meisho',
    { yakkanId: s, meisho: s, kubun: s, tekiyoJigyosha: s, hanIchiran: s, konkyoHoreiJoId: s, keijiHoreiJoId: s, honbunShutoku: s, bikou: s }),
  ot('HoreiKonkyo', '法令根拠', 'An article of a statute the airline documents rest on, keyed like kinyu-horitsu HoreiJo.', 'midashi',
    { horeiJoId: s, horeiId: s, horeiMeisho: s, jo: s, midashi: s, bassui: s, yoshi: s, eGovUrl: s, kaiseiBi: s }),
];

/** Link types as foreign-key properties: source.property -> target primary key. */
export const LINK_TYPES = [
  { apiName: 'kiyakuJigyosha', source: 'Kiyaku', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'kiyakuMae', source: 'Kiyaku', property: 'maeKiyakuId', target: 'Kiyaku' },
  { apiName: 'joKiyaku', source: 'KiyakuJo', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'joOya', source: 'KiyakuJo', property: 'oyaId', target: 'KiyakuJo' },
  { apiName: 'betsuhyoKiyaku', source: 'Betsuhyo', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'kosuKiyaku', source: 'RiboKosu', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'kosuBetsuhyo', source: 'RiboKosu', property: 'betsuhyoId', target: 'Betsuhyo' },
  { apiName: 'danKosu', source: 'RiboKosuDan', property: 'kosuId', target: 'RiboKosu' },
  { apiName: 'tesuryoKiyaku', source: 'Tesuryo', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'chienJo', source: 'ChienSongaikin', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'jutouJo', source: 'Jutou', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'kigenJo', source: 'KigenSoshitsu', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'teishiJo', source: 'RiyouTeishi', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'torikeshiJo', source: 'ShikakuTorikeshi', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'kozaJo', source: 'KozaFurikaeIgai', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'seniMoto', source: 'Seni', property: 'motoJoutaiId', target: 'Joutai' },
  { apiName: 'seniSaki', source: 'Seni', property: 'sakiJoutaiId', target: 'Joutai' },
  { apiName: 'seniKisoku', source: 'Seni', property: 'kisokuId', target: 'Kisoku' },
  { apiName: 'kisokuKiyaku', source: 'Kisoku', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'shikiKiyaku', source: 'KansaiShiki', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'jigyoshaOya', source: 'Jigyosha', property: 'oyaJigyoshaId', target: 'Jigyosha' },
  { apiName: 'kokugaishaJigyosha', source: 'Kokugaisha', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'shukoKokugaisha', source: 'Shuko', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'shukoKuko', source: 'Shuko', property: 'kukoId', target: 'Kuko' },
  { apiName: 'kishuKokugaisha', source: 'Kishu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'domeiKokugaisha', source: 'Domei', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'kurasuKokugaisha', source: 'ZasekiKurasu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'kadoHakkosha', source: 'JalKado', property: 'hakkoshaId', target: 'Jigyosha' },
  { apiName: 'kadoKiyaku', source: 'JalKado', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'zaimuJigyosha', source: 'Zaimu', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'teikeiJigyosha', source: 'Teikei', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'rirekiKiyaku', source: 'TesuryoRitsuRireki', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'raunjiKuko', source: 'Raunji', property: 'kukoId', target: 'Kuko' },
  { apiName: 'hoyuJigyosha', source: 'KitaiHoyu', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'koroKokugaisha', source: 'Koro', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'koroShuppatsu', source: 'Koro', property: 'shuppatsuKukoId', target: 'Kuko' },
  { apiName: 'koroTochaku', source: 'Koro', property: 'tochakuKukoId', target: 'Kuko' },
  { apiName: 'yoyakuKokugaisha', source: 'YoyakuKurasu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'yoyakuZaseki', source: 'YoyakuKurasu', property: 'kurasuId', target: 'ZasekiKurasu' },
  { apiName: 'yakkanKonkyo', source: 'Yakkan', property: 'konkyoHoreiJoId', target: 'HoreiKonkyo' },
  { apiName: 'yakkanKeiji', source: 'Yakkan', property: 'keijiHoreiJoId', target: 'HoreiKonkyo' },
] as const;

export type Fact = Record<string, unknown> & { id: string; connectorId: string };
const ATTRS = new Map<string, string[]>(OBJECT_TYPES.map((o) => [o.id, Object.keys(o.attributes)]));

/** A fact of one ObjectType. Every declared property is present (null when unknown), so the snapshot conforms. */
export function fact(type: string, key: string, props: Record<string, unknown>): Fact {
  const names = ATTRS.get(type);
  if (!names) throw new Error(`ribo-jal: unknown ObjectType ${type}`);
  for (const k of Object.keys(props)) if (!names.includes(k)) throw new Error(`ribo-jal: ${type} has no property ${k}`);
  const id = `${type}:${key}`;
  // A short subject IRI: every RDF quad repeats it, and the long key stays queryable as `id`.
  const out: Fact = { id, iri: `urn:rj:${crypto.createHash('sha256').update(id).digest('hex').slice(0, 16)}`, connectorId: `${CONNECTOR}.${type}` };
  for (const k of names) {
    const v = props[k];
    out[k] = v === undefined ? null : v;
  }
  return out;
}

// ── Snapshot ─────────────────────────────────────────────────────────────────

const objectTypesSpec = () => OBJECT_TYPES.map((o) => ({ id: o.id, name: o.name, key: ['id'], titleProperty: o.titleProperty, attributes: { ...o.attributes } }));
const connectorsSpec = () => OBJECT_TYPES.map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `ribo-jal ${o.id}`, objectType: o.id, status: 'implemented' }));

/** Pin the facts as one snapshot that the public Worker accepts (WORKER_SNAPSHOT_LIMITS). */
export function buildSnapshot(facts: Fact[], id: string = SNAPSHOT_ID): { basisCid: string; carBytes: Uint8Array; blockCids: string[]; stats: unknown } {
  const ids = new Set<string>();
  for (const f of facts) { if (ids.has(f.id)) throw new Error(`ribo-jal: duplicate fact id ${f.id}`); ids.add(f.id); }
  const snap = buildOntologySnapshot({ id, includeDefaults: false, objectTypes: objectTypesSpec(), connectors: connectorsSpec(), facts }, { limits: WORKER_SNAPSHOT_LIMITS });
  verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  return { basisCid: snap.basisCid, carBytes: snap.carBytes, blockCids: snap.blockCids, stats: snap.stats };
}

/** Links whose foreign key names no fact: a dangling link is a bug in the data, not in a query. */
export function danglingLinks(facts: Fact[]): { link: string; from: string; to: string }[] {
  const ids = new Set(facts.map((f) => f.id));
  const out: { link: string; from: string; to: string }[] = [];
  for (const f of facts) {
    const type = f.id.slice(0, f.id.indexOf(':'));
    for (const lk of LINK_TYPES) {
      if (lk.source !== type) continue;
      const v = f[lk.property];
      if (v === null || v === undefined || v === '') continue;
      if (!ids.has(`${lk.target}:${v}`)) out.push({ link: lk.apiName, from: f.id, to: `${lk.target}:${v}` });
    }
  }
  return out;
}

export function linkCount(facts: Fact[]): number {
  let n = 0;
  for (const f of facts) {
    const type = f.id.slice(0, f.id.indexOf(':'));
    for (const lk of LINK_TYPES) if (lk.source === type && f[lk.property] !== null && f[lk.property] !== '') n += 1;
  }
  return n;
}

// ── Local content-addressed store ────────────────────────────────────────────

/** The two ontologies, one snapshot each: the public Worker caps a snapshot at 8 MiB. */
export const SNAPSHOTS = ['kiyaku', 'jal'] as const;
export type SnapshotName = (typeof SNAPSHOTS)[number];
export interface Manifest { schema: string; at: string; prev: string | null; snapshots: Record<SnapshotName, string>; counts: Record<string, number>; links: number; sources: number; published: { url: string; receiptCids: Record<string, string | null>; at: string } | null }

/**
 * Split the facts into the two snapshots. Each one carries the rows its links point to:
 * the kiyaku snapshot copies the Jigyosha rows it links to, the jal snapshot copies the Kiyaku rows.
 */
export function partition(kiyaku: Fact[], jal: Fact[]): Record<SnapshotName, Fact[]> {
  const typeOf = (f: Fact) => f.id.slice(0, f.id.indexOf(':'));
  // Only the Jigyosha rows the kiyaku rows link to, with their parents: the kiyaku snapshot is close to 8 MiB.
  const jig = new Map(jal.filter((f) => typeOf(f) === 'Jigyosha').map((f) => [String(f.jigyoshaId), f]));
  const need = new Set<string>();
  const add = (id: unknown) => { const f = jig.get(String(id)); if (f && !need.has(String(id))) { need.add(String(id)); add(f.oyaJigyoshaId); } };
  for (const f of kiyaku) add(f.jigyoshaId);
  return {
    kiyaku: [...kiyaku, ...[...need].map((id) => jig.get(id)!)],
    jal: [...jal, ...kiyaku.filter((f) => typeOf(f) === 'Kiyaku')],
  };
}

export function defaultStoreDir(): string {
  return process.env.YATAVERSE_RIBO_JAL_DIR ?? path.join(os.homedir(), '.local/share/yataverse/ribo-jal');
}

function plain(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'bigint') return Number(v);
  return v;
}

export class RiboJalStore {
  readonly dir: string;
  constructor(dir = defaultStoreDir()) { this.dir = dir; }
  carPath(cid: string) { return path.join(this.dir, 'cars', `${cid}.car`); }
  putCar(cid: string, bytes: Uint8Array) {
    fs.mkdirSync(path.join(this.dir, 'cars'), { recursive: true, mode: 0o700 });
    const p = this.carPath(cid);
    if (!fs.existsSync(p)) { fs.writeFileSync(p + '.tmp', bytes, { mode: 0o600 }); fs.renameSync(p + '.tmp', p); }
  }
  carBytes(cid: string): Uint8Array { return new Uint8Array(fs.readFileSync(this.carPath(cid))); }
  /** Read and verify: every block against its CID and the snapshot against the expected basis. */
  load(cid: string) { return verifyOntologySnapshot(this.carBytes(cid), { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: cid }); }
  putManifest(m: Manifest): string {
    const bytes = encodeDagCbor(m);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    fs.mkdirSync(path.join(this.dir, 'blocks'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(this.dir, 'blocks', cid), bytes, { mode: 0o600 });
    fs.writeFileSync(path.join(this.dir, 'HEAD.tmp'), cid + '\n', { mode: 0o600 });
    fs.renameSync(path.join(this.dir, 'HEAD.tmp'), path.join(this.dir, 'HEAD'));
    return cid;
  }
  getManifest(cid: string): Manifest {
    const bytes = new Uint8Array(fs.readFileSync(path.join(this.dir, 'blocks', cid)));
    verifyBlock(cid, bytes);
    return plain(decodeDagCbor(bytes).value) as Manifest;
  }
  head(): string | null {
    try { return fs.readFileSync(path.join(this.dir, 'HEAD'), 'utf8').trim() || null; } catch { return null; }
  }
}

// ── SQL ──────────────────────────────────────────────────────────────────────

// The public Worker's limits (worker/src/ontology.mts WORKER_SQL_LIMITS), so a local answer is one the live endpoint also gives.
export const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

/** Read-only SQL over a verified snapshot (local). */
export function riboJalSqlLocal(snapshot: ReturnType<typeof verifyOntologySnapshot>, query: string, maxRows = 1000) {
  return executeSql(snapshot, query, { limits: { ...SQL_LIMITS, maxResultRows: maxRows } });
}

/** Read-only SQL against the live Worker: the snapshot is read from the Yataverse bytes plane by CID. */
export async function riboJalSqlLive(cid: string, query: string, opts: { url?: string; fetchImpl?: typeof fetch } = {}) {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(new URL('/ontology/sql', opts.url ?? LIVE_URL), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid, query }), signal: AbortSignal.timeout(60_000),
  });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(`ribo-jal: live SQL HTTP ${res.status}${body?.error ? ` ${JSON.stringify(body.error)}` : ''}`);
  return body;
}

// ── Kotoba OaC (kotoba/oac/v1) generated from OBJECT_TYPES ───────────────────

const RANGE: Record<string, string> = { string: ':kotoba/String', long: ':kotoba/I64', double: ':kotoba/F64', boolean: ':kotoba/Bool' };
const kebab = (x: string) => x.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/** The canonical kotoba/oac/v1 module text. ontology/ribo-jal/ribo-jal.kotoba must equal this (test + `kotoba --check`). */
export function toKotoba(): string {
  const out: string[] = [
    '; kotoba/oac/v1 module for the MUFGカード リボ規約 and JAL group ontology (codex:mufg-jal-ontology-sql).',
    '; Generated from src/ribo-jal.mts OBJECT_TYPES / LINK_TYPES by `node scripts/ribo-jal.mts kotoba`; do not edit by hand.',
    '; Keys shared with codex:kinyu-horitsu-ontology-sql (Jigyosha, Kiyaku, KiyakuJo) and with',
    '; network-awai-apex ontology/domains/travel-collector.kotoba (Kuko, Kokugaisha).',
    '(ontology yataverse.ribo-jal',
    '  (:version 1)',
    '  (:schema-version "kotoba/oac/v1")',
    '  (:status :proposed)',
    '  (:issue "codex:mufg-jal-ontology-sql")',
    '  (:iri-base "https://yataverse.com/ontology/ribo-jal#")',
    '  (:storage-tier :warm-car)',
    '  (:storage-backend :backblaze-b2-only)',
  ];
  for (const o of OBJECT_TYPES) {
    const ns = kebab(o.id);
    const props = Object.keys(o.attributes);
    out.push('', `  (class :ribo-jal/${o.id}`, `    (:api-name "${o.id}")`, `    (:display-name "${o.name}")`,
      `    (:primary-key :${ns}/id)`, `    (:title-property :${ns}/${kebab(o.titleProperty)})`,
      `    (:required [:${ns}/id])`, `    (:optional [${props.map((p) => `:${ns}/${kebab(p)}`).join(' ')}])`,
      `    (:meaning ${JSON.stringify(o.meaning)}))`);
    out.push(`  (property :${ns}/id (:domain :ribo-jal/${o.id}) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))`);
    for (const p of props) out.push(`  (property :${ns}/${kebab(p)} (:domain :ribo-jal/${o.id}) (:range ${RANGE[o.attributes[p]]}) (:cardinality :zero-or-one))`);
  }
  out.push('');
  for (const lk of LINK_TYPES) out.push(`  (link :ribo-jal/${lk.apiName} (:from :ribo-jal/${lk.source}) (:to :ribo-jal/${lk.target}) (:foreign-key :${kebab(lk.source)}/${kebab(lk.property)}))`);
  out.push('  )', '');
  return out.join('\n');
}
