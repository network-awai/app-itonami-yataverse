// 金融・法律 ontology in Yataverse Ontology SQL (codex:kinyu-horitsu-ontology-sql).
//
//   Shokancho <- Horei -> HoreiJo <- Seiyaku -> KiyakuJo | Shohin       (法令 -> 条項 -> 制約 -> 規約条項・商品)
//   Jigyosha -> Toroku (免許・登録) / Shohin -> KuriageHensai / Furikomi / Kiyaku -> KiyakuJo -> TekigoHantei
//   Gaidorain, Hanrei, Kikan (指定信用情報機関・ADR・相談窓口), Seido (総量規制・債務整理・預金保険 ...)
//   HensaiHoshiki -> HensaiSchedule (payoff rows), SqlView (saved SELECTs)
//
// Public primary sources only. Every row carries sourceUrl, retrievedAt, han (版), confidence and jotai
// (observed | derived | hypothesis); `validateFacts` refuses a row without them. Copyright: excerpts (bassui) are at
// most 125 characters, everything else is a paraphrase (yoshi) plus the URL. Legal content is informational only
// and is not legal advice (MENSEKI). The owner's own signed contracts are not read: `checkContract` takes a
// contract the owner feeds in later (requiresOwner) and applies the same deterministic rules.
//
// Storage follows fleet-fs (#423): facts are pinned as `yataverse.ontology.snapshot/v1` shards (CARv2, 0x0401
// index) in a local content-addressed store, listed by a DAG-CBOR manifest; `publish` puts each shard on
// yataverse.com, whose block store is Backblaze B2 (no R2, no Durable Object). Queries verify every shard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODEC_DAG_CBOR, cidFor, verifyBlock } from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import { parseCar } from './car.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql, withOntologySqlTables } from './ontology-sql.mts';
import { FOUNDRY_SNAPSHOT_LIMITS, WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';
import { packCarV2 } from './snapshot-v2/carv2.mts';
import { EXCERPT_MAX } from './kinyu-horei.mts';

export const SCOPE = 'codex:kinyu-horitsu-ontology-sql';
export const MANIFEST_SCHEMA = 'yataverse.kinyu-horitsu.manifest/v1';
export const CONNECTOR = 'kinyu.horitsu';
export const MENSEKI = '本データは公開一次情報に基づく情報提供であり、法的助言ではありません。個別の判断は弁護士・認定司法書士等の専門家にご相談ください。 (Informational only; not legal advice.)';
const MiB = 1024 ** 2;
export const SQL_HARD_LIMITS = Object.freeze({ maxScanRows: 500_000, maxResultRows: 50_000, maxOutputBytes: 32 * MiB, timeoutMs: 60_000 });
/** The live Worker loads one snapshot at a time; keep each shard inside its limits (WORKER_SNAPSHOT_LIMITS). */
export const SHARD_BUDGET = Object.freeze({ maxFacts: 2_400, maxQuads: Math.floor(WORKER_SNAPSHOT_LIMITS.maxQuads * 0.9) });

// ── ObjectTypes ──────────────────────────────────────────────────────────────

const s = 'string', l = 'long', d = 'double', b = 'boolean', t = 'timestamp';
/** Provenance on every ObjectType. jotai: observed (read from the source), derived (computed), hypothesis. */
const PROV = { sourceUrl: s, retrievedAt: t, han: s, confidence: d, jotai: s, chuki: s } as const;

export const OBJECT_TYPES = [
  { id: 'Shokancho', name: '所管 (Shokancho)', titleProperty: 'meisho', meaning: '法令・登録を所管する官庁・機関',
    attributes: { shokanchoId: s, meisho: s, url: s, ...PROV } },
  { id: 'Horei', name: '法令 (Horei)', titleProperty: 'meisho', meaning: 'e-Gov 法令検索の法令 (法律・政令・府省令)',
    attributes: { horeiId: s, lawId: s, meisho: s, ryakusho: s, horeiBango: s, shubetsu: s, shokanchoId: s, eGovUrl: s, lawRevisionId: s, sekoubi: s, joCount: l, shutoku: s, ...PROV } },
  { id: 'HoreiJo', name: '法令条項 (HoreiJo)', titleProperty: 'joLabel', meaning: '法令の条・項・号。bassui は125字以内の抜粋',
    attributes: { horeiJoId: s, horeiId: s, horeiMeisho: s, jo: s, ko: l, go: s, joLabel: s, midashi: s, hen: s, sho: s, setsu: s, bassui: s, yoshi: s, koCount: l, sakujo: b, eGovUrl: s, apiUrl: s, sekoubi: s, ...PROV } },
  { id: 'Gaidorain', name: 'ガイドライン・自主規制 (Gaidorain)', titleProperty: 'meisho', meaning: '監督指針・ガイドライン・自主規制規則',
    attributes: { gaidorainId: s, meisho: s, hakkosha: s, shokanchoId: s, url: s, yoshi: s, kanrenHoreiId: s, ...PROV } },
  { id: 'Hanrei', name: '判例 (Hanrei)', titleProperty: 'jiken', meaning: '最高裁判例の要旨 (言い換え)',
    attributes: { hanreiId: s, saibansho: s, hanketsubi: s, jikenBango: s, jiken: s, yoshi: s, kanrenHoreiJoId: s, url: s, ...PROV } },
  { id: 'Kikan', name: '機関 (Kikan)', titleProperty: 'meisho', meaning: '指定信用情報機関・指定紛争解決機関・相談窓口・協会・預金保険機構',
    attributes: { kikanId: s, meisho: s, shubetsu: s, konkyoHoreiJoId: s, shokanchoId: s, url: s, yoshi: s, taisho: s, ...PROV } },
  { id: 'Seido', name: '制度 (Seido)', titleProperty: 'meisho', meaning: '総量規制・債務整理・預金保険などの制度と数値',
    attributes: { seidoId: s, meisho: s, bunrui: s, konkyoHoreiJoId: s, yoshi: s, suuchi: d, tani: s, kikanId: s, ...PROV } },
  { id: 'Jigyosha', name: '事業者 (Jigyosha)', titleProperty: 'meisho', meaning: '銀行・信金・信組・労金・カード会社・貸金業者',
    attributes: { jigyoshaId: s, meisho: s, gyotai: s, keiretsu: s, houjinBango: s, todofuken: s, honten: s, shokan: s, url: s, kinyuAdrKikanId: s, shinyoJohoKikan: s, yokinHoken: b, ...PROV } },
  { id: 'Toroku', name: '免許・登録 (Toroku)', titleProperty: 'torokuBango', meaning: '銀行免許・貸金業登録・割賦販売法の登録',
    attributes: { torokuId: s, jigyoshaId: s, seido: s, torokuBango: s, torokubi: s, shokan: s, konkyoHoreiJoId: s, meisho: s, asOf: s, ...PROV } },
  { id: 'Shohin', name: '商品 (Shohin)', titleProperty: 'meisho', meaning: 'カード・リボ・分割・キャッシング・カードローン・預金口座',
    attributes: { shohinId: s, jigyoshaId: s, shubetsu: s, meisho: s, kokusaiBrand: s, nenkaihi: l, nenkaihiJoken: s, nenritsuMin: d, nenritsuMax: d, chienSongaikinRitsu: d, hensaiHoshikiId: s, kuriageWeb: b, kuriageAtm: b, kuriageFurikomi: b, kuriageDenwa: b, kiyakuId: s, url: s, ...PROV } },
  { id: 'KuriageHensai', name: '繰上返済 (KuriageHensai)', titleProperty: 'channel', meaning: '繰上返済・一括返済・増額返済の方法と窓口',
    attributes: { kuriageId: s, shohinId: s, jigyoshaId: s, taisho: s, channel: s, zengaku: b, ichibu: b, tesuryo: s, uketsuke: s, yoshi: s, ...PROV } },
  { id: 'Furikomi', name: '振込 (Furikomi)', titleProperty: 'furikomiId', meaning: '振込の受付時限・手数料・当日扱い',
    attributes: { furikomiId: s, jigyoshaId: s, channel: s, saki: s, kingakuKubun: s, tesuryo: l, tesuryoChuki: s, shimekiri: s, moreTime: b, yoshi: s, ...PROV } },
  { id: 'Kiyaku', name: '規約・約款 (Kiyaku)', titleProperty: 'meisho', meaning: '会員規約・預金規定・約款の版',
    attributes: { kiyakuId: s, jigyoshaId: s, meisho: s, shubetsu: s, kaiteibi: s, url: s, teikeiYakkan: b, joCount: l, ...PROV } },
  { id: 'KiyakuJo', name: '規約条項 (KiyakuJo)', titleProperty: 'kiyakuJoId', meaning: '規約の条・項・号 (抜粋125字以内と要旨)',
    attributes: { kiyakuJoId: s, kiyakuId: s, jigyoshaId: s, jo: l, ko: l, go: l, midashi: s, bassui: s, yoshi: s, bunrui: s, ritsu: d, ...PROV } },
  { id: 'Seiyaku', name: '制約 (Seiyaku)', titleProperty: 'seiyakuId', meaning: '法令条項が規約条項・商品・論点を制約する関係',
    attributes: { seiyakuId: s, horeiJoId: s, taishoShubetsu: s, taishoId: s, bunrui: s, tekiyoJoken: s, seiyakuShurui: s, jogenRitsu: d, yoshi: s, ...PROV } },
  { id: 'TekigoHantei', name: '適合判定 (TekigoHantei)', titleProperty: 'hanteiId', meaning: '規約条項の法令適合性チェック結果 (決定的ルール)',
    attributes: { hanteiId: s, kiyakuJoId: s, kiyakuId: s, jigyoshaId: s, seiyakuId: s, horeiJoId: s, ruleId: s, kekka: s, riyu: s, kiyakuChi: d, horeiChi: d, checkedAt: t, menseki: s, ...PROV } },
  { id: 'HensaiHoshiki', name: '返済方式 (HensaiHoshiki)', titleProperty: 'meisho', meaning: '元金定額・元利定額・残高スライド・日割計算の式',
    attributes: { hoshikiId: s, meisho: s, keisanShiki: s, yoshi: s, nissuKijun: s, ...PROV } },
  { id: 'HensaiSchedule', name: '返済予定 (HensaiSchedule)', titleProperty: 'scheduleId', meaning: '標準シナリオの返済予定 (payoff view)',
    attributes: { scheduleId: s, simId: s, hoshikiId: s, gankin: l, nenritsu: d, kai: l, nissu: l, zandakaMae: l, rishi: l, gankinBubun: l, hensaigaku: l, zandakaAto: l, ruikeiRishi: l, ...PROV } },
  { id: 'SqlView', name: '保存SQL (SqlView)', titleProperty: 'viewId', meaning: '例示・ビュー相当の SELECT 文',
    attributes: { viewId: s, meisho: s, sql: s, setsumei: s, ...PROV } },
] as const;

export type TypeId = typeof OBJECT_TYPES[number]['id'];
const KEY_ATTR: Record<TypeId, string> = {
  Shokancho: 'shokanchoId', Horei: 'horeiId', HoreiJo: 'horeiJoId', Gaidorain: 'gaidorainId', Hanrei: 'hanreiId', Kikan: 'kikanId', Seido: 'seidoId',
  Jigyosha: 'jigyoshaId', Toroku: 'torokuId', Shohin: 'shohinId', KuriageHensai: 'kuriageId', Furikomi: 'furikomiId', Kiyaku: 'kiyakuId', KiyakuJo: 'kiyakuJoId',
  Seiyaku: 'seiyakuId', TekigoHantei: 'hanteiId', HensaiHoshiki: 'hoshikiId', HensaiSchedule: 'scheduleId', SqlView: 'viewId',
};

/** Link types, as foreign-key properties: source.property -> target primary key. */
export const LINK_TYPES = [
  { apiName: 'horeiShokancho', source: 'Horei', property: 'shokanchoId', target: 'Shokancho' },
  { apiName: 'joHorei', source: 'HoreiJo', property: 'horeiId', target: 'Horei' },
  { apiName: 'gaidorainHorei', source: 'Gaidorain', property: 'kanrenHoreiId', target: 'Horei' },
  { apiName: 'hanreiJo', source: 'Hanrei', property: 'kanrenHoreiJoId', target: 'HoreiJo' },
  { apiName: 'kikanKonkyo', source: 'Kikan', property: 'konkyoHoreiJoId', target: 'HoreiJo' },
  { apiName: 'seidoKonkyo', source: 'Seido', property: 'konkyoHoreiJoId', target: 'HoreiJo' },
  { apiName: 'jigyoshaAdr', source: 'Jigyosha', property: 'kinyuAdrKikanId', target: 'Kikan' },
  { apiName: 'torokuJigyosha', source: 'Toroku', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'torokuKonkyo', source: 'Toroku', property: 'konkyoHoreiJoId', target: 'HoreiJo' },
  { apiName: 'shohinJigyosha', source: 'Shohin', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'shohinKiyaku', source: 'Shohin', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'shohinHoshiki', source: 'Shohin', property: 'hensaiHoshikiId', target: 'HensaiHoshiki' },
  { apiName: 'kuriageShohin', source: 'KuriageHensai', property: 'shohinId', target: 'Shohin' },
  { apiName: 'kuriageJigyosha', source: 'KuriageHensai', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'furikomiJigyosha', source: 'Furikomi', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'kiyakuJigyosha', source: 'Kiyaku', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'joKiyaku', source: 'KiyakuJo', property: 'kiyakuId', target: 'Kiyaku' },
  { apiName: 'seiyakuHoreiJo', source: 'Seiyaku', property: 'horeiJoId', target: 'HoreiJo' },
  { apiName: 'hanteiKiyakuJo', source: 'TekigoHantei', property: 'kiyakuJoId', target: 'KiyakuJo' },
  { apiName: 'hanteiSeiyaku', source: 'TekigoHantei', property: 'seiyakuId', target: 'Seiyaku' },
  { apiName: 'hanteiHoreiJo', source: 'TekigoHantei', property: 'horeiJoId', target: 'HoreiJo' },
  { apiName: 'scheduleHoshiki', source: 'HensaiSchedule', property: 'hoshikiId', target: 'HensaiHoshiki' },
] as const;

export type Fact = Record<string, unknown> & { id: string; connectorId: string };
const ATTRS = new Map<string, string[]>(OBJECT_TYPES.map((o) => [o.id, Object.keys(o.attributes)]));
const TYPES = new Map<string, Record<string, string>>(OBJECT_TYPES.map((o) => [o.id, o.attributes as Record<string, string>]));

/** One fact. The key attribute is set from `key`; the fact id is `<Type>:<key>`. Unknown properties are refused. */
export function fact(type: TypeId, key: string, props: Record<string, unknown>): Fact {
  const attrs = ATTRS.get(type);
  if (!attrs) throw new Error(`kinyu: unknown ObjectType ${type}`);
  for (const [k, v] of Object.entries(props)) if (v !== undefined && !attrs.includes(k)) throw new Error(`kinyu: ${type} has no property ${k}`);
  const out: Fact = { id: `${type}:${key}`, connectorId: `${CONNECTOR}.${type}` };
  for (const k of attrs) out[k] = props[k] ?? null;
  out[KEY_ATTR[type]] = key;
  return out;
}

export const typeOf = (f: Fact) => f.connectorId.slice(CONNECTOR.length + 1) as TypeId;
export const keyOf = (f: Fact) => String(f[KEY_ATTR[typeOf(f)]]);

const JOTAI = new Set(['observed', 'derived', 'hypothesis']);
const PERSONAL = /(〒?\d{3}-\d{4}\s*[^\s]*様|@[a-z0-9-]+\.[a-z]{2,}|\b\d{14,16}\b)/i;

/** Fail closed on a row without provenance, an over-long excerpt, a dangling link or personal-looking data. */
export function validateFacts(facts: Fact[]): { ok: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  const ids = new Map<string, Set<string>>();
  for (const f of facts) {
    const type = typeOf(f);
    if (!ids.has(type)) ids.set(type, new Set());
    if (ids.get(type)!.has(keyOf(f))) errors.push(`duplicate ${f.id}`);
    ids.get(type)!.add(keyOf(f));
  }
  for (const f of facts) {
    const type = typeOf(f);
    if (!f.sourceUrl || !/^https:\/\//.test(String(f.sourceUrl))) errors.push(`${f.id}: sourceUrl must be https`);
    if (!f.retrievedAt || Number.isNaN(Date.parse(String(f.retrievedAt)))) errors.push(`${f.id}: retrievedAt missing`);
    if (typeof f.confidence !== 'number' || f.confidence < 0 || f.confidence > 1) errors.push(`${f.id}: confidence must be 0..1`);
    if (!JOTAI.has(String(f.jotai))) errors.push(`${f.id}: jotai must be observed|derived|hypothesis`);
    if (f.han == null) errors.push(`${f.id}: han (版) missing`);
    if (typeof f.bassui === 'string' && [...f.bassui].length > EXCERPT_MAX) errors.push(`${f.id}: bassui over ${EXCERPT_MAX} chars`);
    for (const [k, v] of Object.entries(f)) if (typeof v === 'string' && k !== 'sql' && PERSONAL.test(v)) errors.push(`${f.id}.${k}: looks like personal data`);
    const attrs = TYPES.get(type)!;
    for (const [k, ty] of Object.entries(attrs)) {
      const v = f[k];
      if (v == null) continue;
      if ((ty === 'long' && !Number.isInteger(v)) || (ty === 'double' && typeof v !== 'number') || (ty === 'boolean' && typeof v !== 'boolean') || ((ty === 'string' || ty === 'timestamp') && typeof v !== 'string')) errors.push(`${f.id}.${k}: expected ${ty}`);
    }
  }
  for (const lk of LINK_TYPES) {
    const targets = ids.get(lk.target) ?? new Set();
    for (const f of facts) {
      if (typeOf(f) !== lk.source) continue;
      const v = f[lk.property];
      if (v == null) continue;
      if (!targets.has(String(v))) {
        // Links into the sibling MUFG/JAL snapshot (src/ribo-kiyaku.mts) resolve when both are loaded.
        const external = lk.target === 'KiyakuJo' || lk.target === 'Kiyaku' || (lk.target === 'Jigyosha' && String(v).startsWith('jigyosha:'));
        (external ? warnings : errors).push(`${f.id}.${lk.property} -> ${lk.target} ${v} not in this dataset`);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

// ── Payoff math (返済方式) ─────────────────────────────────────────────────────

export interface PayoffRow { kai: number; nissu: number; zandakaMae: number; rishi: number; gankinBubun: number; hensaigaku: number; zandakaAto: number; ruikeiRishi: number }
export type PayoffMethod = 'gankin-teigaku' | 'ganri-teigaku' | 'zandaka-slide-ganri' | 'zandaka-slide-gankin';

/** 残高スライドの標準テーブル (illustrative; each issuer publishes its own in the 規約 別表). */
export const SLIDE_TABLE: { upTo: number; hensai: number }[] = [
  { upTo: 100_000, hensai: 5_000 }, { upTo: 200_000, hensai: 10_000 }, { upTo: 300_000, hensai: 15_000 },
  { upTo: 400_000, hensai: 20_000 }, { upTo: 500_000, hensai: 25_000 }, { upTo: Infinity, hensai: 30_000 },
];

/**
 * Deterministic payoff schedule. Interest is 日割 floor(残高 × 年率 × 日数 / 365) by default (nissuList gives each
 * period's day count, e.g. JCB's 26 then 31 days), or 月割 floor(残高 × 年率 / 12) with kikan 'tsukiwari'.
 * - gankin-teigaku: pays `amount` of principal plus that period's interest.
 * - ganri-teigaku: pays `amount` in total, interest first (リボ 元利定額 / ローン 元利均等 when amount is the annuity).
 * - zandaka-slide-*: the payment steps with the opening balance (SLIDE_TABLE), as 元利 or 元金.
 * Stops at zero, or after `maxKai` periods; a payment that does not cover the interest throws (負の償却).
 */
export function payoff(opts: { gankin: number; nenritsu: number; method: PayoffMethod; amount?: number; nissu?: number; nissuList?: number[]; kikan?: 'hiwari' | 'tsukiwari'; maxKai?: number; table?: typeof SLIDE_TABLE }): PayoffRow[] {
  const { gankin, nenritsu, method } = opts;
  const nissu = opts.nissu ?? 30, maxKai = opts.maxKai ?? 600, table = opts.table ?? SLIDE_TABLE;
  if (!(gankin > 0) || !Number.isInteger(gankin)) throw new Error('payoff: gankin must be a positive integer (yen)');
  if (!(nenritsu >= 0 && nenritsu < 1)) throw new Error('payoff: nenritsu is a fraction, e.g. 0.15');
  const rows: PayoffRow[] = [];
  let bal = gankin, cum = 0;
  for (let kai = 1; bal > 0 && kai <= maxKai; kai += 1) {
    const days = opts.nissuList?.[kai - 1] ?? nissu;
    // 日割: floor(残高 × 年率 × 日数 / 365). 月割 (楽天・セディナビ等): floor(残高 × 年率 / 12).
    const rishi = opts.kikan === 'tsukiwari' ? Math.floor(bal * nenritsu / 12) : Math.floor(bal * nenritsu * days / 365);
    const slide = table.find((x) => bal <= x.upTo)!.hensai;
    let principal: number;
    if (method === 'gankin-teigaku') principal = Math.min(bal, opts.amount ?? 10_000);
    else if (method === 'zandaka-slide-gankin') principal = Math.min(bal, slide);
    else {
      const pay = method === 'ganri-teigaku' ? (opts.amount ?? 10_000) : slide;
      if (pay <= rishi) throw new Error(`payoff: payment ${pay} does not cover interest ${rishi} (negative amortization)`);
      principal = Math.min(bal, pay - rishi);
    }
    const zandakaAto = bal - principal;
    cum += rishi;
    rows.push({ kai, nissu: opts.kikan === 'tsukiwari' ? 0 : days, zandakaMae: bal, rishi, gankinBubun: principal, hensaigaku: principal + rishi, zandakaAto, ruikeiRishi: cum });
    bal = zandakaAto;
  }
  return rows;
}

/** Level payment (元利均等) for n months at a monthly rate r = nenritsu/12, rounded up to the yen. */
export function ganriKintoGaku(gankin: number, nenritsu: number, n: number): number {
  const r = nenritsu / 12;
  return r === 0 ? Math.ceil(gankin / n) : Math.ceil(gankin * r / (1 - (1 + r) ** -n));
}

// ── Checker (契約書・規約の条項 → 法令適合性) ────────────────────────────────────

export type Kekka = 'tekigo' | 'futekigo-utagai' | 'yo-kakunin' | 'hypothesis' | 'taisho-gai';
export interface ClauseInput {
  kiyakuJoId: string; kiyakuId: string; jigyoshaId?: string | null; bunrui: string; ritsu?: number | null;
  /** Full text is optional and stays in memory; only rule outcomes are stored. */
  text?: string | null; bassui?: string | null;
  /** What the clause applies to: shopping-ikkai (1回払い), bunkatsu, ribo, cashing, card-loan, yokin, other. */
  torihiki?: string | null; sourceUrl: string; retrievedAt: string; han: string;
}
export interface HanteiResult { ruleId: string; horeiJoId: string; seiyakuId: string; kekka: Kekka; riyu: string; kiyakuChi: number | null; horeiChi: number | null; confidence: number; jotai: 'derived' | 'hypothesis' }

const H = (lawId: string, jo: string, ko?: number, go?: string) => `horei:${lawId}:jo${jo}${ko ? `:ko${ko}` : ''}${go ? `:go${go}` : ''}`;
export const LAW = {
  kappan: '336AC0000000159', kashikin: '358AC1000000032', risoku: '329AC0000000100', shusshi: '329AC0000000195', minpo: '129AC0000000089',
  shohisha: '412AC0000000061', kojin: '415AC0000000057', ginko: '356AC0000000059', shikin: '421AC0000000059', hanshu: '419AC0000000022',
  kinsho: '323AC0000000025', denshi: '413AC0000000095', tokusho: '351AC0000000057', yokinHoken: '346AC0000000034', hasan: '416AC0000000075',
  saisei: '411AC0000000225', shihoShoshi: '325AC1000000197', bengoshi: '324AC1000000205', yokinshaHogo: '417AC1000000094', furikome: '419AC1000000133',
  kinyuService: '412AC0000000101', shinkin: '326AC1000000238', kyodoKumiai: '324AC0000000183', kappanRei: '336CO0000000341', kappanKisoku: '336M50000400095',
  kashikinRei: '358CO0000000181', kashikinKisoku: '358M50000040040', kokuminSeikatsu: '414AC0000000123', shoho: '132AC0000000048',
} as const;
export const horeiJoId = H;

/** 利息制限法第1条の上限 (元本の額による). Fraction per year. */
export function risokuSeigen(gankin: number): { ritsu: number; go: string } {
  return gankin < 100_000 ? { ritsu: 0.20, go: '1' } : gankin < 1_000_000 ? { ritsu: 0.18, go: '2' } : { ritsu: 0.15, go: '3' };
}

const LOAN = new Set(['cashing', 'card-loan', 'kashitsuke']);
const KAPPAN_BUNKATSU = new Set(['bunkatsu']);
const KAPPAN_RIBO = new Set(['ribo']);
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
const seiyakuIdFor = (rule: string, hj: string) => `seiyaku:${rule}:${hj.replace(/^horei:/, '')}`;

/** The deterministic rules. Each returns zero or more results for a clause. Rates are fractions (0.146 = 14.6%). */
export const RULES: { ruleId: string; bunrui: string[]; yoshi: string; apply: (c: ClauseInput) => Omit<HanteiResult, 'ruleId' | 'seiyakuId'>[] }[] = [
  { ruleId: 'R-chien-shohisha-9-2', bunrui: ['chien-songaikin'], yoshi: '消費者契約の金銭債務の遅延損害金は年14.6%を超える部分が無効 (消費者契約法9条1項2号)。金銭消費貸借は利息制限法が優先 (同法11条2項)。',
    apply: (c) => {
      if (c.torihiki && LOAN.has(c.torihiki)) return [];
      const hj = H(LAW.shohisha, '9', 1, '2');
      if (c.ritsu == null) return [{ horeiJoId: hj, kekka: 'yo-kakunin', riyu: '遅延損害金の率が読み取れない', kiyakuChi: null, horeiChi: 0.146, confidence: 0.5, jotai: 'derived' }];
      return [{ horeiJoId: hj, kekka: c.ritsu <= 0.146 + 1e-9 ? 'tekigo' : 'futekigo-utagai', riyu: `規約 ${pct(c.ritsu)} / 上限 14.60%`, kiyakuChi: c.ritsu, horeiChi: 0.146, confidence: c.torihiki ? 0.9 : 0.75, jotai: 'derived' }];
    } },
  { ruleId: 'R-chien-kappan-30-3', bunrui: ['chien-songaikin'], yoshi: '包括信用購入あっせん (分割払い, 2条3項1号) の不履行時の請求は残額+法定利率 (民法404条, 年3%) の遅延損害金まで (割賦販売法30条の3第2項)。',
    apply: (c) => {
      if (!(c.torihiki && KAPPAN_BUNKATSU.has(c.torihiki))) return c.torihiki ? [] : [{ horeiJoId: H(LAW.kappan, '30-3', 2), kekka: 'yo-kakunin', riyu: '取引区分 (1回・分割・リボ・キャッシング) が未指定。分割払いなら法定利率が上限', kiyakuChi: c.ritsu ?? null, horeiChi: 0.03, confidence: 0.5, jotai: 'derived' }];
      const hj = H(LAW.kappan, '30-3', 2);
      if (c.ritsu == null) return [{ horeiJoId: hj, kekka: 'yo-kakunin', riyu: '率が読み取れない', kiyakuChi: null, horeiChi: 0.03, confidence: 0.5, jotai: 'derived' }];
      const mentions = /割賦販売法|法定利率/.test(c.text ?? c.bassui ?? '');
      return [{ horeiJoId: hj, kekka: c.ritsu <= 0.03 + 1e-9 || mentions ? 'tekigo' : 'futekigo-utagai', riyu: `分割払い: 規約 ${pct(c.ritsu)} / 法定利率 3.00%${mentions ? ' (規約が割賦販売法・法定利率の適用を留保)' : ''}`, kiyakuChi: c.ritsu, horeiChi: 0.03, confidence: mentions ? 0.7 : 0.8, jotai: mentions ? 'hypothesis' : 'derived' }];
    } },
  { ruleId: 'R-chien-risoku-7', bunrui: ['chien-songaikin'], yoshi: '営業的金銭消費貸借 (キャッシング・カードローン) の遅延損害金は年20%を超える部分が無効 (利息制限法7条1項)。',
    apply: (c) => {
      if (!(c.torihiki && LOAN.has(c.torihiki))) return [];
      const hj = H(LAW.risoku, '7', 1);
      if (c.ritsu == null) return [{ horeiJoId: hj, kekka: 'yo-kakunin', riyu: '率が読み取れない', kiyakuChi: null, horeiChi: 0.20, confidence: 0.5, jotai: 'derived' }];
      return [{ horeiJoId: hj, kekka: c.ritsu <= 0.20 + 1e-9 ? 'tekigo' : 'futekigo-utagai', riyu: `キャッシング: 規約 ${pct(c.ritsu)} / 上限 20.00%`, kiyakuChi: c.ritsu, horeiChi: 0.20, confidence: 0.9, jotai: 'derived' }];
    } },
  { ruleId: 'R-rishi-risoku-1', bunrui: ['rishi', 'cashing-rishi', 'kashitsuke-rishi'], yoshi: '金銭消費貸借の利息は元本10万円未満20%・100万円未満18%・以上15%を超える部分が無効 (利息制限法1条)。貸金業者は超える契約自体が禁止 (貸金業法12条の8第1項)。',
    apply: (c) => {
      const hj = H(LAW.risoku, '1', 1);
      if (c.ritsu == null) return [{ horeiJoId: hj, kekka: 'yo-kakunin', riyu: '利率が読み取れない', kiyakuChi: null, horeiChi: 0.15, confidence: 0.5, jotai: 'derived' }];
      // A single rate must hold for every principal the product allows; 15% is safe for all, 18% needs < 1,000,000.
      const kekka: Kekka = c.ritsu <= 0.15 + 1e-9 ? 'tekigo' : c.ritsu <= 0.18 + 1e-9 ? 'yo-kakunin' : c.ritsu <= 0.20 + 1e-9 ? 'yo-kakunin' : 'futekigo-utagai';
      const riyu = kekka === 'tekigo' ? `規約 ${pct(c.ritsu)} ≤ 15% (全元本帯で適合)` : kekka === 'yo-kakunin' ? `規約 ${pct(c.ritsu)}: 元本${c.ritsu <= 0.18 + 1e-9 ? '100万円未満' : '10万円未満'}の場合のみ適合。極度額・残高との対応を確認` : `規約 ${pct(c.ritsu)} > 20%`;
      return [{ horeiJoId: hj, kekka, riyu, kiyakuChi: c.ritsu, horeiChi: c.ritsu <= 0.18 + 1e-9 ? (c.ritsu <= 0.15 + 1e-9 ? 0.15 : 0.18) : 0.20, confidence: 0.85, jotai: 'derived' }];
    } },
  { ruleId: 'R-rishi-shusshi-5-2', bunrui: ['rishi', 'cashing-rishi', 'kashitsuke-rishi', 'chien-songaikin'], yoshi: '業として貸付けを行う者の年20%超の利息 (遅延損害金を含む) の契約は刑事罰 (出資法5条2項)。',
    apply: (c) => {
      if (c.bunrui === 'chien-songaikin' && !(c.torihiki && LOAN.has(c.torihiki))) return [];
      if (c.ritsu == null) return [];
      return [{ horeiJoId: H(LAW.shusshi, '5', 2), kekka: c.ritsu <= 0.20 + 1e-9 ? 'tekigo' : 'futekigo-utagai', riyu: `規約 ${pct(c.ritsu)} / 刑事上限 20.00%`, kiyakuChi: c.ritsu, horeiChi: 0.20, confidence: 0.9, jotai: 'derived' }];
    } },
  { ruleId: 'R-ribo-tesuryo-hyoji', bunrui: ['ribo-tesuryo'], yoshi: 'ショッピングのリボ手数料は利息制限法の「利息」ではなく上限規制はない。割賦販売法は手数料率 (実質年率) の表示・情報提供を義務付ける (30条, 30条の2の3)。',
    apply: (c) => {
      if (c.torihiki && LOAN.has(c.torihiki)) return [];
      return [{ horeiJoId: H(LAW.kappan, '30', 1), kekka: c.ritsu != null ? 'tekigo' : 'yo-kakunin', riyu: c.ritsu != null ? `手数料率 ${pct(c.ritsu)} が実質年率で表示されている (上限規制なし)` : '手数料率の表示が読み取れない', kiyakuChi: c.ritsu ?? null, horeiChi: null, confidence: 0.7, jotai: 'derived' }];
    } },
  { ruleId: 'R-kigen-kappan-30-2-4', bunrui: ['kigen-no-rieki'], yoshi: '分割・リボの支払遅滞を理由に期限の利益を失わせるには20日以上の期間を定めた書面 (又は電磁的方法) の催告が必要。反する特約は無効 (割賦販売法30条の2の4)。',
    apply: (c) => {
      if (c.torihiki && LOAN.has(c.torihiki)) return [{ horeiJoId: H(LAW.minpo, '137'), kekka: 'tekigo', riyu: 'キャッシング等の金銭消費貸借: 割賦販売法30条の2の4の適用外。期限の利益喪失特約は民法137条の法定事由に加えて合意可能', kiyakuChi: null, horeiChi: null, confidence: 0.6, jotai: 'hypothesis' }];
      const txt = c.text ?? c.bassui ?? '';
      const has20 = /(二十|20)日以上/.test(txt) && /催告/.test(txt);
      const hasCarve = /割賦販売法/.test(txt);
      const kekka: Kekka = has20 ? 'tekigo' : hasCarve ? 'hypothesis' : txt ? 'yo-kakunin' : 'yo-kakunin';
      return [{ horeiJoId: H(LAW.kappan, '30-2-4', 1), kekka, riyu: has20 ? '20日以上の書面催告を規定' : hasCarve ? '割賦販売法の適用を留保する文言あり。20日催告の明記は抜粋から確認できない' : '20日以上の催告手続の記載が抜粋から確認できない (本文・別条の確認が必要)', kiyakuChi: null, horeiChi: 20, confidence: has20 ? 0.85 : 0.5, jotai: has20 ? 'derived' : 'hypothesis' }];
    } },
  { ruleId: 'R-jutou-kappan-30-5', bunrui: ['jutou'], yoshi: 'リボ (2条3項2号) の弁済金は 遅延損害金→手数料→料率の高い元本 の順に充当したものとみなして抗弁の接続を適用 (割賦販売法30条の5)。規約の充当順序は民法490条により合意で定められる。',
    apply: (c) => {
      const txt = c.text ?? c.bassui ?? '';
      const out: Omit<HanteiResult, 'ruleId' | 'seiyakuId'>[] = [{ horeiJoId: H(LAW.minpo, '490'), kekka: 'tekigo', riyu: '合意による充当順序の定めは民法490条で有効 (消費者契約法10条の一方的不利益に当たるかは別途)', kiyakuChi: null, horeiChi: null, confidence: 0.6, jotai: 'hypothesis' }];
      if (!c.torihiki || KAPPAN_RIBO.has(c.torihiki)) out.push({ horeiJoId: H(LAW.kappan, '30-5', 1), kekka: 'yo-kakunin', riyu: /遅延損害金/.test(txt) && /手数料/.test(txt) ? '規約の充当順序が遅延損害金・手数料を先にしており、30条の5のみなし充当と整合する可能性' : '抗弁の接続の場面では規約の順序にかかわらず30条の5のみなし充当が適用される', kiyakuChi: null, horeiChi: null, confidence: 0.55, jotai: 'hypothesis' });
      return out;
    } },
  { ruleId: 'R-kuriage-minpo-136', bunrui: ['kuriage-hensai'], yoshi: '期限は債務者の利益のためと推定され、債務者は期限の利益を放棄して繰上返済できる。ただし相手方の利益を害することはできない (民法136条)。',
    apply: (c) => {
      const needsConsent = /承認|承諾|同意を得/.test(c.text ?? c.bassui ?? '');
      return [{ horeiJoId: H(LAW.minpo, '136', 2), kekka: needsConsent ? 'hypothesis' : 'tekigo', riyu: needsConsent ? '繰上返済に事業者の承認を要する定め。民法136条2項は債務者による期限の利益の放棄を認める (相手方の利益は害せない)。承認要件の運用 (拒否の有無) は要確認' : '繰上返済 (期限の利益の放棄) を認める条項', kiyakuChi: null, horeiChi: null, confidence: needsConsent ? 0.5 : 0.7, jotai: needsConsent ? 'hypothesis' : 'derived' }];
    } },
  { ruleId: 'R-henko-minpo-548-4', bunrui: ['kiyaku-henko', 'other-henko'], yoshi: '定型約款の変更は相手方の一般の利益に適合するか、契約目的に反せず合理的であり、効力発生時期を定めて周知する必要がある (民法548条の4)。',
    apply: (c) => [{ horeiJoId: H(LAW.minpo, '548-4', 1), kekka: /周知|インターネット|公表|通知/.test(c.text ?? c.bassui ?? '') ? 'tekigo' : 'yo-kakunin', riyu: '変更の効力発生時期・周知方法の記載を確認', kiyakuChi: null, horeiChi: null, confidence: 0.55, jotai: 'hypothesis' }] },
  { ruleId: 'R-ippoteki-shohisha-10', bunrui: ['shikaku-torikeshi', 'riyou-teishi', 'menseki'], yoshi: '任意規定に比べ消費者の権利を制限し義務を加重する条項で信義則に反し一方的に害するものは無効 (消費者契約法10条)。条項の合理性は個別判断。',
    apply: (c) => [{ horeiJoId: H(LAW.shohisha, '10', 1), kekka: 'hypothesis', riyu: '会員資格の取消・利用停止等は事業者の裁量条項。不当性は個別事情で判断され、決定的には判定できない', kiyakuChi: null, horeiChi: null, confidence: 0.4, jotai: 'hypothesis' }] },
  { ruleId: 'R-shinyo-kappan-30-2', bunrui: ['shinyo-joho', 'kojin-joho'], yoshi: '包括信用購入あっせん業者は指定信用情報機関の特定信用情報を使って支払可能見込額を調査する (割賦販売法30条の2第3項)。貸金業者は信用情報の提供に本人の同意が必要 (貸金業法41条の36)。',
    apply: (c) => [{ horeiJoId: H(LAW.kappan, '30-2', 3), kekka: /信用情報機関/.test(c.text ?? c.bassui ?? '') ? 'tekigo' : 'yo-kakunin', riyu: '指定信用情報機関への登録・利用の同意条項', kiyakuChi: null, horeiChi: null, confidence: 0.6, jotai: 'derived' },
      ...(c.torihiki && LOAN.has(c.torihiki) ? [{ horeiJoId: H(LAW.kashikin, '41-36', 1), kekka: 'yo-kakunin' as Kekka, riyu: 'キャッシング部分: 信用情報提供の同意取得', kiyakuChi: null, horeiChi: null, confidence: 0.6, jotai: 'derived' as const }] : [])] },
];

/** Apply every rule to a clause. Deterministic: same input, same output (no clock, no network). */
export function checkClause(c: ClauseInput): HanteiResult[] {
  const out: HanteiResult[] = [];
  for (const r of RULES) {
    if (!r.bunrui.includes(c.bunrui)) continue;
    for (const x of r.apply(c)) out.push({ ...x, ruleId: r.ruleId, seiyakuId: seiyakuIdFor(r.ruleId, x.horeiJoId) });
  }
  if (!out.length) out.push({ ruleId: 'R-none', horeiJoId: '', seiyakuId: '', kekka: 'taisho-gai', riyu: `分類 ${c.bunrui} に対応するルールなし`, kiyakuChi: c.ritsu ?? null, horeiChi: null, confidence: 1, jotai: 'derived' });
  return out;
}

/** Seiyaku rows for every rule outcome (rule-level, independent of any one clause). */
export function ruleSeiyakuFacts(retrievedAt: string): Fact[] {
  const probe: ClauseInput[] = [];
  for (const r of RULES) for (const bunrui of r.bunrui) for (const torihiki of [null, 'shopping-ikkai', 'bunkatsu', 'ribo', 'cashing']) probe.push({ kiyakuJoId: 'probe', kiyakuId: 'probe', bunrui, torihiki, ritsu: 0.1, text: '', sourceUrl: 'https://laws.e-gov.go.jp/', retrievedAt, han: '' });
  const seen = new Map<string, Fact>();
  for (const c of probe) for (const r of RULES) {
    if (!r.bunrui.includes(c.bunrui)) continue;
    for (const x of r.apply(c)) {
      const id = seiyakuIdFor(r.ruleId, x.horeiJoId);
      if (seen.has(id)) continue;
      const lawId = x.horeiJoId.split(':')[1];
      seen.set(id, fact('Seiyaku', id, { horeiJoId: x.horeiJoId, taishoShubetsu: 'bunrui', taishoId: r.bunrui.join(','), bunrui: r.bunrui.join(','), tekiyoJoken: r.ruleId, seiyakuShurui: x.horeiChi != null && x.horeiChi < 1 ? 'jogen-ritsu' : 'kyoko-kitei', jogenRitsu: x.horeiChi != null && x.horeiChi < 1 ? x.horeiChi : null, yoshi: r.yoshi, sourceUrl: `https://laws.e-gov.go.jp/law/${lawId}`, retrievedAt, han: 'e-Gov current', confidence: 0.9, jotai: 'derived', chuki: MENSEKI }));
    }
  }
  return [...seen.values()];
}

/** TekigoHantei rows for clauses (KiyakuJo facts or owner-fed clauses). */
export function hanteiFacts(clauses: ClauseInput[], checkedAt: string): Fact[] {
  const out: Fact[] = [];
  for (const c of clauses) for (const r of checkClause(c)) {
    if (r.kekka === 'taisho-gai') continue;
    const hanteiId = `hantei:${c.kiyakuJoId}:${r.ruleId}:${r.horeiJoId.replace(/^horei:/, '')}`;
    out.push(fact('TekigoHantei', hanteiId, { kiyakuJoId: c.kiyakuJoId, kiyakuId: c.kiyakuId, jigyoshaId: c.jigyoshaId ?? null, seiyakuId: r.seiyakuId, horeiJoId: r.horeiJoId, ruleId: r.ruleId, kekka: r.kekka, riyu: r.riyu, kiyakuChi: r.kiyakuChi, horeiChi: r.horeiChi, checkedAt, menseki: MENSEKI, sourceUrl: c.sourceUrl, retrievedAt: c.retrievedAt, han: c.han, confidence: r.confidence, jotai: r.jotai }));
  }
  return out;
}

export function clauseFromFact(f: Fact, torihiki?: string | null): ClauseInput {
  return { kiyakuJoId: String(f.kiyakuJoId), kiyakuId: String(f.kiyakuId), jigyoshaId: (f.jigyoshaId as string) ?? jigyoshaOfKiyaku(String(f.kiyakuId)), bunrui: String(f.bunrui), ritsu: toFraction(f.ritsu), bassui: f.bassui as string | null, text: [f.bassui, f.yoshi].filter(Boolean).join(' '), torihiki: torihiki ?? torihikiOf(f), sourceUrl: String(f.sourceUrl), retrievedAt: String(f.retrievedAt), han: String(f.han) };
}
/** Rates arrive as fractions (0.1455) or percent strings/numbers ('14.55', 14.55, '年14.55%'); normalise to a fraction. */
export function toFraction(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return n > 1 ? Math.round(n * 1e4) / 1e6 : n;
}
/** kiyaku:<jigyosha-slug>:<kiyaku-slug>:<han> -> jigyosha:<jigyosha-slug> (the shared key scheme). */
export const jigyoshaOfKiyaku = (kiyakuId: string) => /^kiyaku:[^:]+:/.test(kiyakuId) ? `jigyosha:${kiyakuId.split(':')[1]}` : null;
/** The 取引区分 a clause is about, from its text (shopping vs cashing). Unknown stays null (rules then ask to confirm). */
export function torihikiOf(f: Record<string, unknown>): string | null {
  const t = `${f.midashi ?? ''} ${f.bassui ?? ''} ${f.yoshi ?? ''}`;
  if (/キャッシング|融資|貸付|カードローン/.test(t)) return 'cashing';
  if (/リボ/.test(t)) return 'ribo';
  if (/分割/.test(t)) return 'bunkatsu';
  if (/ショッピング|1回払|一回払/.test(t)) return 'shopping-ikkai';
  return null;
}

/** Owner contract template (requiresOwner): the owner fills it from their own signed contract; nothing is invented. */
export const CONTRACT_TEMPLATE = {
  schema: 'yataverse.kinyu-horitsu.contract-input/v1',
  requiresOwner: true,
  note: 'Fill from your own signed contract. Keep it local; only rule outcomes are stored, never the text, names, card or account numbers.',
  kiyakuId: 'kiyaku:owner:<slug>:<YYYY-MM>',
  jigyoshaId: 'jigyosha:<slug or hb<法人番号>>',
  han: '<版 as printed>',
  sourceUrl: 'https://<issuer public page of the same 版, if any>',
  retrievedAt: '<ISO time you read it>',
  clauses: [
    { jo: 112, ko: 1, bunrui: 'chien-songaikin', torihiki: 'shopping-ikkai', ritsu: 0.1455, text: '<optional: clause text, used in memory only>' },
    { jo: 118, ko: 1, bunrui: 'kigen-no-rieki', torihiki: 'ribo', text: '<optional>' },
  ],
} as const;

export function checkContract(input: { kiyakuId: string; jigyoshaId?: string; han: string; sourceUrl: string; retrievedAt: string; clauses: { jo: number; ko?: number; go?: number; bunrui: string; torihiki?: string; ritsu?: number; text?: string }[] }): HanteiResult[] & { kiyakuJoId?: string }[] {
  const out: (HanteiResult & { kiyakuJoId: string })[] = [];
  for (const c of input.clauses) {
    const kiyakuJoId = `${input.kiyakuId}:jo${c.jo}${c.ko ? `:ko${c.ko}` : ''}${c.go ? `:go${c.go}` : ''}`;
    for (const r of checkClause({ kiyakuJoId, kiyakuId: input.kiyakuId, jigyoshaId: input.jigyoshaId, bunrui: c.bunrui, torihiki: c.torihiki ?? null, ritsu: c.ritsu ?? null, text: c.text ?? null, sourceUrl: input.sourceUrl, retrievedAt: input.retrievedAt, han: input.han })) out.push({ ...r, kiyakuJoId });
  }
  return out;
}

// ── Snapshot shards, CAS store and manifest ──────────────────────────────────

const objectTypesSpec = () => OBJECT_TYPES.map((o) => ({ id: o.id, name: o.name, key: ['id'], titleProperty: o.titleProperty, attributes: { ...o.attributes } }));
const connectorsSpec = () => OBJECT_TYPES.map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `Kinyu Horitsu ${o.id}`, objectType: o.id, status: 'implemented' }));

export function quadEstimate(facts: Fact[]): number {
  let n = 0;
  for (const f of facts) for (const [k, v] of Object.entries(f)) if (v != null && k !== 'connectorId') n += 1;
  return n + facts.length * 2;
}

/** Pin facts as one ontology snapshot; return CARv1 (for car-put), CARv2 (local store) and the basis CID. */
export function buildShard(id: string, facts: Fact[]): { basisCid: string; car: Uint8Array; carV1: Uint8Array; facts: number } {
  const snap = buildOntologySnapshot({ id, includeDefaults: false, objectTypes: objectTypesSpec(), connectors: connectorsSpec(), facts }, { limits: FOUNDRY_SNAPSHOT_LIMITS });
  const v1 = parseCar(snap.carBytes, { maxBlocks: 100_000 });
  const packed = packCarV2(v1.roots, v1.blocks);
  return { basisCid: snap.basisCid, car: packed.archiveBytes, carV1: snap.carBytes, facts: facts.length };
}

/** Split a domain's facts into shards that the live Worker can load (fact and quad budgets). */
export function shardFacts(facts: Fact[], budget = SHARD_BUDGET): Fact[][] {
  const out: Fact[][] = [];
  let cur: Fact[] = [], q = 0;
  for (const f of facts) {
    const fq = quadEstimate([f]);
    if (cur.length && (cur.length + 1 > budget.maxFacts || q + fq > budget.maxQuads)) { out.push(cur); cur = []; q = 0; }
    cur.push(f); q += fq;
  }
  if (cur.length || !out.length) out.push(cur);
  return out;
}

export interface ShardRef { domain: string; part: number; basisCid: string; facts: number; counts: Record<string, number>; published?: boolean }
export interface Manifest { schema: string; scope: string; at: string; prev: string | null; shards: ShardRef[]; coverage: Record<string, number>; notObtainable: string[]; menseki: string }

export function defaultCasDir(): string {
  return process.env.YATAVERSE_KINYU_DIR ?? path.join(os.homedir(), '.local/share/yataverse/kinyu-horitsu');
}

function plain(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'bigint') return Number(v);
  return v;
}

export class KinyuStore {
  readonly dir: string;
  constructor(dir = defaultCasDir()) { this.dir = dir; }
  carPath(cid: string) { return path.join(this.dir, 'cars', `${cid}.car`); }
  putCar(cid: string, bytes: Uint8Array) {
    fs.mkdirSync(path.join(this.dir, 'cars'), { recursive: true, mode: 0o700 });
    const p = this.carPath(cid);
    if (!fs.existsSync(p)) { fs.writeFileSync(p + '.tmp', bytes, { mode: 0o600 }); fs.renameSync(p + '.tmp', p); }
  }
  loadShard(cid: string) {
    return verifyOntologySnapshot(new Uint8Array(fs.readFileSync(this.carPath(cid))), { limits: FOUNDRY_SNAPSHOT_LIMITS, expectedBasisCid: cid });
  }
  putManifest(m: Manifest): string {
    const bytes = encodeDagCbor(m);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    fs.mkdirSync(path.join(this.dir, 'blocks'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(this.dir, 'blocks', cid), bytes, { mode: 0o600 });
    fs.writeFileSync(path.join(this.dir, 'HEAD.tmp'), cid + '\n', { mode: 0o600 });
    fs.renameSync(path.join(this.dir, 'HEAD.tmp'), path.join(this.dir, 'HEAD'));
    return cid;
  }
  manifestBytes(cid: string): Uint8Array { return new Uint8Array(fs.readFileSync(path.join(this.dir, 'blocks', cid))); }
  getManifest(cid: string): Manifest {
    const bytes = this.manifestBytes(cid);
    verifyBlock(cid, bytes);
    return plain(decodeDagCbor(bytes).value) as Manifest;
  }
  head(): string | null {
    try { return fs.readFileSync(path.join(this.dir, 'HEAD'), 'utf8').trim() || null; } catch { return null; }
  }
}

const TABLES = OBJECT_TYPES.map((o) => o.id.toLowerCase());

/** Verify every shard of a manifest and expose their union as one SQL snapshot pinned to the manifest CID. */
export function openDataset(store: KinyuStore, manifestCid: string | null = store.head(), extraShards: ReturnType<KinyuStore['loadShard']>[] = []) {
  if (!manifestCid) throw new Error('kinyu: no manifest yet (run build first)');
  const manifest = store.getManifest(manifestCid);
  const snaps = [...manifest.shards.map((s) => store.loadShard(s.basisCid)), ...extraShards];
  return { manifest, manifestCid, snapshot: unionSnapshots(snaps, manifestCid), shards: snaps.length };
}

export function unionSnapshots(snaps: any[], basisCid: string) {
  if (!snaps.length) throw new Error('kinyu: no shards');
  const tables = new Map();
  const names = new Set<string>([...TABLES]);
  for (const sn of snaps) for (const k of sn.tables.keys()) names.add(k);
  for (const name of names) {
    const parts = snaps.map((x) => x.tables.get(name)).filter(Boolean);
    if (!parts.length) continue;
    const rows = parts.flatMap((p: any) => p.rows);
    const tpl = parts[0];
    const merged = Object.defineProperties({}, Object.getOwnPropertyDescriptors(tpl));
    const pkIndex = new Map();
    for (const r of rows) pkIndex.set(String(r.id), r);
    const columnMap = new Map(tpl.columnMap);
    const columnTypes = new Map(tpl.columnTypes);
    for (const p of parts.slice(1)) {
      for (const [k, v] of p.columnMap ?? []) if (!columnMap.has(k)) columnMap.set(k, v);
      for (const [k, v] of p.columnTypes ?? []) if (!columnTypes.has(k)) columnTypes.set(k, v);
    }
    for (const [k, v] of [['rows', rows], ['pkIndex', pkIndex], ['columnMap', columnMap], ['columnTypes', columnTypes]] as const) {
      Object.defineProperty(merged, k, { value: v, writable: true, enumerable: true, configurable: true });
    }
    tables.set(name, merged);
  }
  const u = withOntologySqlTables(snaps[0], tables);
  Object.defineProperty(u, 'basisCid', { value: basisCid, enumerable: true, configurable: true });
  return u;
}

export function datasetSql(snapshot: any, sql: string, maxRows = 5_000) {
  return executeSql(snapshot, sql, { hardLimits: SQL_HARD_LIMITS, limits: { maxScanRows: SQL_HARD_LIMITS.maxScanRows, maxResultRows: maxRows, timeoutMs: SQL_HARD_LIMITS.timeoutMs } });
}

// ── Kotoba OaC (kotoba/oac/v1) projection of OBJECT_TYPES ─────────────────────

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const KOTOBA_TYPE: Record<string, string> = { string: ':kotoba/String', long: ':kotoba/Long', double: ':kotoba/Double', boolean: ':kotoba/Boolean', timestamp: ':kotoba/Instant' };

/** Deterministic kotoba/oac/v1 module text for the ObjectTypes and link types (checked by the test for parity). */
export function kotobaModule(): string {
  const lines = [
    '; kotoba/oac/v1 module for the 金融・法律 ontology (codex:kinyu-horitsu-ontology-sql).',
    '; Generated from src/kinyu-horitsu.mts OBJECT_TYPES / LINK_TYPES by `node scripts/kinyu-horitsu.mts kotoba`; do not edit by hand.',
    '; Informational only, not legal advice.',
    '(ontology yataverse.kinyu-horitsu',
    '  (:version 1)',
    '  (:schema-version "kotoba/oac/v1")',
    '  (:status :proposed)',
    '  (:iri-base "https://yataverse.com/ontology/kinyu-horitsu#")',
    '  (:storage-tier :warm-carv2)',
  ];
  for (const o of OBJECT_TYPES) {
    const ns = kebab(o.id);
    const key = KEY_ATTR[o.id];
    lines.push('', `  (class :${ns}/${o.id}`, `    (:api-name "${o.id}")`, `    (:display-name "${o.name}")`, `    (:primary-key :${ns}/${kebab(key)})`, `    (:title-property :${ns}/${kebab(o.titleProperty)})`, `    (:identity-kind :kotoba/String)`);
    lines.push(`    (:required [${[key, 'sourceUrl', 'retrievedAt', 'han', 'confidence', 'jotai'].map((k) => `:${ns}/${kebab(k)}`).join(' ')}])`);
    lines.push(`    (:properties {${Object.entries(o.attributes).map(([k, ty]) => `:${ns}/${kebab(k)} ${KOTOBA_TYPE[ty]}`).join(', ')}})`);
    lines.push(`    (:meaning "${o.meaning}"))`);
  }
  for (const lk of LINK_TYPES) lines.push('', `  (link :${kebab(lk.apiName)}`, `    (:from :${kebab(lk.source)}/${lk.source}) (:to :${kebab(lk.target)}/${lk.target})`, `    (:via :${kebab(lk.source)}/${kebab(lk.property)}) (:cardinality :one))`);
  lines.push(')');
  return lines.join('\n') + '\n';
}
