// Assemble the 金融・法律 facts from the committed data files and the curated module (codex:kinyu-horitsu-ontology-sql).
//
// Inputs (all in the repository, no network):
//   ontology/kinyu-horitsu/data/horei/<lawId>.json  article rows extracted from e-Gov 法令API v2 (`extract`)
//   ontology/kinyu-horitsu/data/registry.json       FSA / METI registry rows (`extract`)
//   ontology/kinyu-horitsu/curated.mts              curated facts with source URLs
// Optional: the sibling module src/ribo-kiyaku.mts (codex:mufg-jal-ontology-sql) exporting riboKiyakuFacts(); its
// KiyakuJo rows are checked by the same rules when present.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  MENSEKI, OBJECT_TYPES, fact, hanteiFacts, clauseFromFact, payoff, ruleSeiyakuFacts, shardFacts, typeOf, validateFacts,
  type Fact, type ClauseInput,
} from './kinyu-horitsu.mts';
import { egovArticleApiUrl, egovLawUrl } from './kinyu-horei.mts';
import { nameKey, type RegistryRow } from './kinyu-registry.mts';
import * as C from '../ontology/kinyu-horitsu/curated.mts';

export const DATA_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../ontology/kinyu-horitsu/data');

export interface HoreiData {
  lawId: string; meisho: string; horeiBango: string; lawRevisionId: string; sekoubi: string | null; retrievedAt: string; sourceUrl: string;
  articles: { jo: string; joLabel: string; midashi: string | null; hen: string | null; sho: string | null; setsu: string | null; sakujo: boolean; bassui: string | null; koCount: number;
    ko?: { ko: number; bassui: string | null; go: { go: string; bassui: string | null }[] }[] }[];
}

export function readHoreiData(dir = DATA_DIR): HoreiData[] {
  const d = path.join(dir, 'horei');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')));
}
export function readRegistry(dir = DATA_DIR): { retrievedAt: string; sources: { file: string; url: string; asOf: string | null; rows: number }[]; rows: RegistryRow[] } {
  const p = path.join(dir, 'registry.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : { retrievedAt: C.RETRIEVED_AT, sources: [], rows: [] };
}

const short = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

function horeiFacts(laws: HoreiData[]): { core: Fact[]; byLaw: Map<string, Fact[]> } {
  const core: Fact[] = [];
  const byLaw = new Map<string, Fact[]>();
  for (const law of laws) {
    const cat = C.HOREI_CATALOG.find((x) => x.lawId === law.lawId);
    const prov = { sourceUrl: law.sourceUrl, retrievedAt: law.retrievedAt, han: law.lawRevisionId, confidence: 0.98, jotai: 'observed', chuki: null };
    const horeiId = `horei:${law.lawId}`;
    core.push(fact('Horei', horeiId, { lawId: law.lawId, meisho: law.meisho, ryakusho: cat?.ryakusho ?? null, horeiBango: law.horeiBango, shubetsu: cat?.shubetsu ?? null, shokanchoId: cat?.shokanchoId ?? null, eGovUrl: egovLawUrl(law.lawId), lawRevisionId: law.lawRevisionId, sekoubi: law.sekoubi, joCount: law.articles.length, shutoku: 'e-Gov 法令API v2 本則', ...prov }));
    const rows: Fact[] = [];
    for (const a of law.articles) {
      const key = `${law.lawId}:${a.jo}`;
      const isKey = C.KO_LEVEL.has(key);
      const base = { horeiId, horeiMeisho: law.meisho, jo: a.jo, joLabel: a.joLabel, midashi: a.midashi, hen: a.hen, sho: a.sho, setsu: a.setsu, sekoubi: law.sekoubi, eGovUrl: egovLawUrl(law.lawId), apiUrl: egovArticleApiUrl(law.lawId, a.jo), ...prov };
      const art = fact('HoreiJo', `horei:${law.lawId}:jo${a.jo}`, { ...base, bassui: a.bassui, yoshi: C.YOSHI[key] ?? null, koCount: a.koCount, sakujo: a.sakujo });
      (isKey ? core : rows).push(art);
      if (!isKey) continue;
      for (const k of a.ko ?? []) {
        core.push(fact('HoreiJo', `horei:${law.lawId}:jo${a.jo}:ko${k.ko}`, { ...base, ko: k.ko, joLabel: `${a.joLabel}第${k.ko}項`, bassui: k.bassui, yoshi: C.YOSHI[`${key}:${k.ko}`] ?? null, sakujo: false }));
        for (const g of k.go) core.push(fact('HoreiJo', `horei:${law.lawId}:jo${a.jo}:ko${k.ko}:go${g.go}`, { ...base, ko: k.ko, go: g.go, joLabel: `${a.joLabel}第${k.ko}項第${g.go}号`, bassui: g.bassui, yoshi: C.YOSHI[`${key}:${k.ko}:${g.go}`] ?? null, sakujo: false }));
      }
    }
    byLaw.set(law.lawId, rows);
  }
  return { core, byLaw };
}

const BANK_GYOTAI = new Set(['toshi-ginko', 'shintaku-ginko', 'chiho-ginko', 'dai2-chiho-ginko', 'sonota-ginko']);
const HOKEN_GYOTAI = new Set([...BANK_GYOTAI, 'shinkin', 'shinkin-rengokai', 'shinkumi', 'shinkumi-rengokai', 'rokin', 'rokin-rengokai']);
const KONKYO: Record<string, string> = {
  'ginko-menkyo': 'jo4', 'shinkin-menkyo': 'jo4', 'shinkumi-ninka': 'jo3', 'rokin-menkyo': '', 'keito-ninka': '', 'kashikin-toroku': 'jo3',
  'houkatsu-shinyo-konyu-assen-toroku': 'jo31', 'kobetsu-shinyo-konyu-assen-toroku': 'jo35-3-23',
};
const KONKYO_LAW: Record<string, string> = { 'ginko-menkyo': C.HOREI_CATALOG.find((x) => x.meisho === '銀行法')!.lawId, 'shinkin-menkyo': C.HOREI_CATALOG.find((x) => x.meisho === '信用金庫法')!.lawId, 'shinkumi-ninka': C.HOREI_CATALOG.find((x) => x.ryakusho === '協金法')!.lawId, 'kashikin-toroku': C.HOREI_CATALOG.find((x) => x.meisho === '貸金業法')!.lawId, 'houkatsu-shinyo-konyu-assen-toroku': C.HOREI_CATALOG[0].lawId, 'kobetsu-shinyo-konyu-assen-toroku': C.HOREI_CATALOG[0].lawId };

function registryFacts(reg: ReturnType<typeof readRegistry>, coreIds: Set<string>): { curated: Fact[]; rest: Fact[]; toroku: Fact[] } {
  const srcUrl = new Map(reg.sources.map((s) => [s.file, s.url]));
  const byHb = new Map<string, string>(), byName = new Map<string, string>();
  const slugByName = new Map(C.JIGYOSHA_SLUG.map((x) => [nameKey(x.meisho), x]));
  const jig = new Map<string, Record<string, unknown>>();
  const toroku: Fact[] = [];
  for (const r of reg.rows) {
    const nk = nameKey(r.meisho);
    const slug = slugByName.get(nk)?.slug;
    let id = slug ?? (r.houjinBango ? byHb.get(r.houjinBango) : undefined) ?? byName.get(nk) ?? (r.houjinBango ? `jigyosha:hb${r.houjinBango}` : `jigyosha:nk${short(nk)}`);
    if (r.houjinBango) byHb.set(r.houjinBango, id);
    byName.set(nk, id);
    const prev = jig.get(id);
    const gyotai = prev && prev.gyotai !== r.gyotai ? [...new Set([...String(prev.gyotai).split(','), r.gyotai])].sort().join(',') : r.gyotai;
    jig.set(id, {
      meisho: prev?.meisho ?? r.meisho, gyotai, houjinBango: prev?.houjinBango ?? r.houjinBango, todofuken: prev?.todofuken ?? r.todofuken, honten: prev?.honten ?? r.honten, shokan: prev?.shokan ?? r.shokan,
      kinyuAdrKikanId: prev?.kinyuAdrKikanId ?? (BANK_GYOTAI.has(r.gyotai) ? 'kikan:zenginkyo-adr' : r.gyotai === 'kashikin' ? 'kikan:jfsa-adr' : null),
      shinyoJohoKikan: prev?.shinyoJohoKikan ?? (r.gyotai.includes('assen') ? 'kikan:cic' : null),
      yokinHoken: HOKEN_GYOTAI.has(String(gyotai).split(',')[0]) || (prev?.yokinHoken as boolean) || false,
      sourceUrl: prev?.sourceUrl ?? srcUrl.get(r.registry), retrievedAt: reg.retrievedAt, han: r.asOf ? `${r.asOf} 現在` : '一覧', confidence: Math.min(Number(prev?.confidence ?? 1), r.confidence), jotai: 'observed',
      chuki: r.gyotai === 'gaikoku-ginko-shiten' ? '外国銀行の在日支店は預金保険の対象外' : String(gyotai).startsWith('shinren') || gyotai === 'shingyoren' || gyotai === 'norinchukin' ? '貯金は農水産業協同組合貯金保険機構の対象' : null,
    });
    const torokuKey = `toroku:${r.seido}:${r.torokuBango ?? r.houjinBango ?? short(nk)}`;
    const lawId = KONKYO_LAW[r.seido];
    toroku.push(fact('Toroku', torokuKey, { jigyoshaId: id, seido: r.seido, torokuBango: r.torokuBango, torokubi: r.torokubi, shokan: r.shokan, konkyoHoreiJoId: lawId && KONKYO[r.seido] ? `horei:${lawId}:${KONKYO[r.seido]}` : null, meisho: r.meisho, asOf: r.asOf, sourceUrl: srcUrl.get(r.registry), retrievedAt: reg.retrievedAt, han: r.asOf ? `${r.asOf} 現在` : '一覧', confidence: r.confidence, jotai: 'observed' }));
  }
  // Curated issuers that are in no registry row still get a row (e.g. a brand page only).
  for (const s of C.JIGYOSHA_SLUG) if (!jig.has(s.slug)) jig.set(s.slug, { meisho: s.meisho, gyotai: 'card', sourceUrl: s.url, retrievedAt: C.RETRIEVED_AT, han: '2026-12-17 閲覧', confidence: 0.7, jotai: 'observed', chuki: '登録一覧の行と名称で突合できなかった (表記差の可能性)' });
  const curated: Fact[] = [], rest: Fact[] = [];
  for (const [id, p] of jig) {
    const s = C.JIGYOSHA_SLUG.find((x) => x.slug === id);
    const f = fact('Jigyosha', id, { ...p, keiretsu: s?.keiretsu ?? null, url: s?.url ?? null });
    (s || coreIds.has(id) ? curated : rest).push(f);
  }
  return { curated, rest, toroku };
}

export interface SiblingModule { riboKiyakuFacts?: () => Fact[] | Promise<Fact[]> }

/** Load the sibling's MUFG/JAL KiyakuJo rows when the module exists (it may not be merged yet). */
export async function loadSiblingKiyakuJo(file = process.env.KINYU_SIBLING_MODULE ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), 'ribo-kiyaku.mts')): Promise<Fact[]> {
  if (!fs.existsSync(file)) return [];
  try {
    const m = await import(file) as SiblingModule;
    const facts = (await m.riboKiyakuFacts?.()) ?? [];
    return facts.filter((f) => String(f.connectorId ?? '').endsWith('.KiyakuJo') || f.kiyakuJoId);
  } catch { return []; }
}

export const SIMULATIONS = [
  { simId: 'sim:ribo-500k-18pct-gankin10k', hoshikiId: 'hoshiki:gankin-teigaku-hiwari', gankin: 500_000, nenritsu: 0.18, method: 'gankin-teigaku' as const, amount: 10_000 },
  { simId: 'sim:ribo-500k-18pct-ganri10k', hoshikiId: 'hoshiki:ganri-teigaku-hiwari', gankin: 500_000, nenritsu: 0.18, method: 'ganri-teigaku' as const, amount: 10_000 },
  { simId: 'sim:ribo-500k-15pct-slide', hoshikiId: 'hoshiki:zandaka-slide-ganri', gankin: 500_000, nenritsu: 0.15, method: 'zandaka-slide-ganri' as const },
  { simId: 'sim:ribo-300k-1764pct-tsukiwari-gankin5k', hoshikiId: 'hoshiki:zandaka-slide-teigaku-tsukiwari', gankin: 300_000, nenritsu: 0.1764, method: 'gankin-teigaku' as const, amount: 5_000, kikan: 'tsukiwari' as const },
  { simId: 'sim:cashing-100k-18pct-ganri5k', hoshikiId: 'hoshiki:ganri-teigaku-hiwari', gankin: 100_000, nenritsu: 0.18, method: 'ganri-teigaku' as const, amount: 5_000 },
  { simId: 'sim:jcb-example-70k-18pct', hoshikiId: 'hoshiki:gankin-teigaku-hiwari', gankin: 70_000, nenritsu: 0.18, method: 'gankin-teigaku' as const, amount: 10_000, nissuList: [26, 31, 30, 31, 30, 31, 31] },
];

export interface Dataset { domains: { domain: string; facts: Fact[] }[]; all: Fact[]; validation: ReturnType<typeof validateFacts>; sibling: number }

/** Every fact, grouped into domains. Deterministic for fixed inputs (checkedAt is the curated RETRIEVED_AT). */
export async function buildDataset(opts: { dir?: string; sibling?: Fact[] } = {}): Promise<Dataset> {
  const at = C.RETRIEVED_AT;
  const laws = readHoreiData(opts.dir);
  const reg = readRegistry(opts.dir);
  const P = (o: Record<string, unknown>) => ({ chuki: null, ...o });
  const core: Fact[] = [];
  for (const x of C.SHOKANCHO) core.push(fact('Shokancho', `shokancho:${x.shokanchoId}`, { ...x, shokanchoId: undefined, sourceUrl: x.url, retrievedAt: at, han: '2026-12-17', confidence: 1, jotai: 'observed' } as Record<string, unknown>));
  const h = horeiFacts(laws);
  // Horei.shokanchoId points at Shokancho keys.
  for (const f of h.core) if (typeOf(f) === 'Horei' && f.shokanchoId) f.shokanchoId = `shokancho:${f.shokanchoId}`;
  core.push(...h.core);
  for (const x of C.KIKAN) core.push(fact('Kikan', x.kikanId, P({ ...x, kikanId: undefined, shokanchoId: x.shokanchoId ? `shokancho:${x.shokanchoId}` : null })));
  for (const x of C.SEIDO) core.push(fact('Seido', x.seidoId, P({ ...x, seidoId: undefined })));
  for (const x of C.GAIDORAIN) core.push(fact('Gaidorain', x.gaidorainId, P({ ...x, gaidorainId: undefined, shokanchoId: `shokancho:${x.shokanchoId}` })));
  for (const x of C.HANREI) core.push(fact('Hanrei', x.hanreiId, P({ ...x, hanreiId: undefined })));
  const coreIds = new Set<string>([...C.SHOHIN, ...C.KURIAGE, ...C.FURIKOMI, ...C.KIYAKU].map((x) => x.jigyoshaId));
  const r = registryFacts(reg, coreIds);
  core.push(...r.curated);
  for (const x of C.SHOHIN) core.push(fact('Shohin', x.shohinId, P({ ...x, shohinId: undefined })));
  for (const x of C.KURIAGE) core.push(fact('KuriageHensai', x.kuriageId, P({ ...x, kuriageId: undefined })));
  for (const x of C.FURIKOMI) core.push(fact('Furikomi', x.furikomiId, P({ ...x, furikomiId: undefined })));
  for (const x of C.KIYAKU) core.push(fact('Kiyaku', x.kiyakuId, P({ ...x, kiyakuId: undefined, joCount: C.KIYAKU_JO.filter((j) => j.kiyakuId === x.kiyakuId).length })));
  const kjo: Fact[] = C.KIYAKU_JO.map((x) => fact('KiyakuJo', x.kiyakuJoId as string, P({ ...x, kiyakuJoId: undefined, torihiki: undefined })));
  core.push(...kjo);
  // Rule-level constraint links, then deterministic checks over every clause we hold or the sibling exposes.
  core.push(...ruleSeiyakuFacts(at));
  const clauses: ClauseInput[] = C.KIYAKU_JO.map((x) => clauseFromFact(kjo.find((f) => f.kiyakuJoId === x.kiyakuJoId)!, (x as { torihiki: string | null }).torihiki));
  const siblingFacts = opts.sibling ?? await loadSiblingKiyakuJo();
  // Sibling rows: checked at 条 level (項/号 inherit bunrui from the 条 through oyaId); the seeds add the 表 rows.
  for (const f of siblingFacts) if (!f.oyaId && f.bunrui && f.bunrui !== 'other') clauses.push(clauseFromFact(f));
  for (const s of C.SIBLING_CLAUSE_SEEDS) clauses.push({ ...s });
  core.push(...hanteiFacts(clauses, at));
  for (const x of C.HENSAI_HOSHIKI) core.push(fact('HensaiHoshiki', x.hoshikiId, P({ ...x, hoshikiId: undefined })));
  for (const sim of SIMULATIONS) {
    for (const row of payoff({ ...sim })) {
      core.push(fact('HensaiSchedule', `${sim.simId}:${String(row.kai).padStart(3, '0')}`, { simId: sim.simId, hoshikiId: sim.hoshikiId, gankin: sim.gankin, nenritsu: sim.nenritsu, ...row, sourceUrl: 'https://www.jcb.co.jp/service/payment/pop/kappan_goriyou.html', retrievedAt: at, han: 'payoff/v1', confidence: 1, jotai: 'derived', chuki: '計算例 (src/kinyu-horitsu.mts payoff)。実際の請求は各社の締切日・日数・端数処理による' }));
    }
  }
  for (const x of C.SQL_VIEWS) core.push(fact('SqlView', x.viewId, P({ ...x, viewId: undefined })));
  const domains: { domain: string; facts: Fact[] }[] = [{ domain: 'core', facts: core }];
  for (const [lawId, rows] of h.byLaw) if (rows.length) domains.push({ domain: `horei-${lawId}`, facts: rows });
  domains.push({ domain: 'registry', facts: [...r.rest, ...r.toroku] });
  const all = domains.flatMap((d) => d.facts);
  return { domains, all, validation: validateFacts([...all, ...siblingFacts.filter((f) => String(f.connectorId ?? '').startsWith('kinyu.horitsu.'))]), sibling: siblingFacts.length };
}

/** Coverage counts for the report. */
export function coverage(all: Fact[]): Record<string, number> {
  const by: Record<string, number> = {};
  for (const o of OBJECT_TYPES) by[o.id] = 0;
  for (const f of all) by[typeOf(f)] += 1;
  const j = all.filter((f) => typeOf(f) === 'Jigyosha');
  const g = (re: RegExp) => j.filter((f) => re.test(String(f.gyotai))).length;
  const hj = all.filter((f) => typeOf(f) === 'HoreiJo');
  const tk = all.filter((f) => typeOf(f) === 'TekigoHantei');
  return {
    ...by,
    'jigyosha.ginko (都銀・地銀・第二地銀・信託・その他)': g(/(^|,)(toshi|chiho|dai2-chiho|shintaku|sonota)-ginko/),
    'jigyosha.gaikoku-ginko-shiten': g(/gaikoku-ginko-shiten/),
    'jigyosha.shinkin': g(/(^|,)shinkin/), 'jigyosha.shinkumi': g(/(^|,)shinkumi/), 'jigyosha.rokin': g(/(^|,)rokin/), 'jigyosha.keito': g(/norinchukin|shinren|shingyoren/),
    'jigyosha.kashikin (財務局長登録)': g(/kashikin/), 'jigyosha.houkatsu (クレジットカード等)': g(/houkatsu/), 'jigyosha.kobetsu': g(/kobetsu/),
    'jigyosha.issuer-curated': all.filter((f) => typeOf(f) === 'Shohin').map((f) => f.jigyoshaId).filter((x, i, a) => a.indexOf(x) === i).length,
    'horei.statutes': by.Horei, 'horeiJo.articles': hj.filter((f) => f.ko == null).length, 'horeiJo.ko-go': hj.filter((f) => f.ko != null).length,
    'links.seiyaku': by.Seiyaku, 'links.hantei': by.TekigoHantei,
    'hantei.tekigo': tk.filter((f) => f.kekka === 'tekigo').length, 'hantei.futekigo-utagai': tk.filter((f) => f.kekka === 'futekigo-utagai').length,
    'hantei.yo-kakunin': tk.filter((f) => f.kekka === 'yo-kakunin').length, 'hantei.hypothesis': tk.filter((f) => f.kekka === 'hypothesis').length,
    'facts.hypothesis': all.filter((f) => f.jotai === 'hypothesis').length,
  };
}

export { shardFacts, MENSEKI };
