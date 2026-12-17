// Murakumo (Qwen4-35B-A3B on the owned Mac mini fleet) drafting for codex:koku-sekai-ontology-sql.
//
// Two kinds of item, both built only from public pages:
//   jo:<doc>:<n>      one article of a 運送約款 or a regulation -> {bunrui, yoshi, suchi}
//   kokugaisha:<code> sections of the public Wikipedia articles of one Japanese airline -> fleet, hubs,
//                     cabins, loyalty tiers, co-brand cards, financials, shareholders
// The batch runs on ~/.orca/tools/murakumo-qwen4-mcp/batch.mts (<= 6 in flight). Every accepted output is
// a draft: the facts built from it are jotai 'hypothesis' unless a deterministic check confirms them
// against the source text (numbers present verbatim). Prompts carry no personal data and no secrets.
import type { Article } from './koku-sekai-parse.mts';

export const BUNRUI = ['teigi', 'tekiyo', 'yoyaku-kokuken', 'unchin-ryokin', 'henko-torikeshi', 'haraimodoshi', 'tenimotsu', 'tojo-kyohi', 'chien-kekko', 'hosho-kyuyo', 'sekinin', 'tetsuzuki', 'sonota'] as const;
export const BUNRUI_MEANING: Record<string, string> = {
  'teigi': '定義', 'tekiyo': '適用範囲・準拠法', 'yoyaku-kokuken': '予約・航空券・搭乗手続', 'unchin-ryokin': '運賃・料金',
  'henko-torikeshi': '旅客による変更・取消', 'haraimodoshi': '払戻し', 'tenimotsu': '手荷物', 'tojo-kyohi': '搭乗拒否・運送拒否・オーバーブッキング',
  'chien-kekko': '遅延・欠航・運航変更', 'hosho-kyuyo': '補償・ケア・代替輸送', 'sekinin': '責任・免責・賠償限度', 'tetsuzuki': '届出・報告・行政手続', 'sonota': 'その他',
};

export interface MurakumoItem { id: string; system: string; prompt: string; schema: unknown; max_tokens: number }

const JO_SYSTEM = 'You read one article of an airline conditions of carriage or an aviation regulation and return JSON only. ' +
  'bunrui is one of: ' + BUNRUI.map((b) => `${b} (${BUNRUI_MEANING[b]})`).join(', ') + '. ' +
  'yoshi is a paraphrase in Japanese of at most 100 characters, in your own words (do not copy sentences). ' +
  'suchi lists the key numbers with units as written (deadlines, amounts, percentages, hours), or null.';

export const JO_SCHEMA = { type: 'object', required: ['bunrui', 'yoshi'], properties: { bunrui: { type: 'string', enum: [...BUNRUI] }, yoshi: { type: 'string' }, suchi: { type: ['string', 'array', 'null'] } } };

export function joItem(doc: string, docName: string, a: Article): MurakumoItem {
  return { id: `jo:${doc}:${a.jo}`, system: JO_SYSTEM, schema: JO_SCHEMA, max_tokens: 400,
    prompt: `Document: ${docName}\nArticle: ${a.jo}${a.midashi ? ` (${a.midashi})` : ''}\nText:\n${a.text.slice(0, 5000)}` };
}

export const AIRLINE_SCHEMA = {
  type: 'object', required: ['hubs', 'fleet'],
  properties: {
    hubs: { type: ['array', 'null'], items: { type: 'string' } },
    fleet: { type: 'array', items: { type: 'object', required: ['kishu'], properties: { kishu: { type: 'string' }, kisu: { type: ['number', 'null'] }, chumon: { type: ['number', 'null'] }, seki: { type: ['string', 'null'] }, kijun: { type: ['string', 'null'] } } } },
    kurasu: { type: ['array', 'null'], items: { type: 'string' } },
    mileage: { type: ['object', 'null'] },
    cards: { type: ['array', 'null'], items: { type: 'object', required: ['meisho'], properties: { meisho: { type: 'string' }, hakkosha: { type: ['string', 'null'] }, burando: { type: ['string', 'null'] }, nenkaihi: { type: ['number', 'null'] }, mileRitsu: { type: ['string', 'null'] } } } },
    zaimu: { type: ['array', 'null'], items: { type: 'object', properties: { kessanKi: { type: ['string', 'null'] }, komoku: { type: ['string', 'null'] }, kingaku: { type: ['number', 'null'] } } } },
    kabunushi: { type: ['array', 'null'], items: { type: 'object', properties: { meisho: { type: 'string' }, hiritsu: { type: ['number', 'null'] } } } },
    domei: { type: ['string', 'null'] },
  },
};

const AIRLINE_SYSTEM = 'You extract facts about one airline from public Wikipedia wikitext and return JSON only. Use only what the text states; never guess. ' +
  'hubs: IATA airport codes of hubs/bases. fleet: one row per aircraft type in the current fleet table (kisu = in service, chumon = on order, seki = seat configuration text, kijun = as-of date if given). ' +
  'kurasu: cabin class names. mileage: {program, tiers:[{name, joken}], sekisan, yukoKigen} or null. ' +
  'cards: co-branded credit cards with issuer (発行会社), brand, annual fee in yen without tax if stated, mile rate. ' +
  'zaimu: financial figures with fiscal year, item and amount in yen (convert 億円 to yen). kabunushi: major shareholders with percent. domei: airline alliance or null. ' +
  'Omit personal names of individuals. Use exactly these keys: ' +
  '{"hubs":["HND"],"fleet":[{"kishu":"Boeing 787-9","kisu":10,"chumon":2,"seki":"C40/Y206","kijun":"2026-07"}],"kurasu":["..."],' +
  '"mileage":{"program":"...","tiers":[{"name":"...","joken":"..."}],"sekisan":"...","yukoKigen":"..."},' +
  '"cards":[{"meisho":"card name","hakkosha":"issuer","burando":"Visa","nenkaihi":2000,"mileRitsu":"..."}],' +
  '"zaimu":[{"kessanKi":"2025年3月期","komoku":"売上高","kingaku":123400000000}],"kabunushi":[{"meisho":"...","hiritsu":50}],"domei":"Star Alliance"}.';

/** Sections of interest, plus the lead (infobox), capped so a prompt stays well inside the 64K context. */
export function airlineSections(wikitext: string, cap = 16000): string {
  const keep = /機材|保有|就航|拠点|座席|クラス|マイレージ|マイル|カード|提携|コードシェア|業績|財務|株主|概要|Fleet|fleet|Cabin|cabin|Frequent|loyalty|Codeshare|Destinations|Hub|Alliance|Financial|Ownership|Corporate/;
  const parts = wikitext.split(/^(?===+[^=\n]+==+\s*$)/m);
  const lead = parts.shift() ?? '';
  const body = parts.filter((p) => keep.test(p.split('\n')[0])).join('\n');
  const strip = (x: string) => x.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/\{\{(?:Cite|cite|citation|Citation)[^{}]*\}\}/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\n{2,}/g, '\n');
  return (strip(lead).slice(0, 5000) + '\n' + strip(body)).slice(0, cap);
}

export function airlineItem(code: string, name: string, pages: { title: string; wikitext: string }[]): MurakumoItem {
  const per = Math.floor(30000 / Math.max(1, pages.length));
  const text = pages.map((p) => `### ${p.title}\n${airlineSections(p.wikitext, per)}`).join('\n\n');
  return { id: `kokugaisha:${code}`, system: AIRLINE_SYSTEM, schema: AIRLINE_SCHEMA, max_tokens: 3000, prompt: `Airline: ${name} (${code})\n\n${text}` };
}

/** Deterministic acceptance of an article draft: known bunrui, short paraphrase, not a copy of the text. */
export function validateJo(item: { prompt: string }, out: any): { ok: boolean; reason?: string } {
  if (!out || !BUNRUI.includes(out.bunrui)) return { ok: false, reason: 'bunrui' };
  const y = String(out.yoshi ?? '');
  if (!y || [...y].length > 160) return { ok: false, reason: 'yoshi length' };
  const text = item.prompt.slice(item.prompt.indexOf('Text:\n') + 6).replace(/\s+/g, '');
  const yy = y.replace(/\s+/g, '');
  for (let i = 0; i + 40 <= yy.length; i += 10) if (text.includes(yy.slice(i, i + 40))) return { ok: false, reason: 'copied' };
  return { ok: true };
}
