// `kaiseki` for codex:koku-sekai-ontology-sql: cached public downloads -> ontology/koku-sekai/*.json.
//
// The raw directory is what the Awai network worker (gad) downloaded; see docs/koku-sekai-ontology-sql.md.
// Output files hold codes, numbers, short excerpts (<= 125 chars), paraphrases and sha256 hashes only.
import fs from 'node:fs';
import path from 'node:path';
import { excerpt, parseWikiFleet, parseCfr, parseCsv, parseDat, parseEgovLaw, parseEurLex, parseYakkan, sha256, type Article } from './koku-sekai-parse.mts';
import { buildRegistry } from './koku-sekai-registry.mts';

export const YAKKAN = [
  { id: 'yakkan:ana-dom:2026-04-01', file: 'ana-dom-260401', kokugaisha: 'ANA', tekiyo: 'ANA,AKX', meisho: '全日本空輸・ANAウイングス 国内旅客運送約款', yuko: '2026-04-01', url: 'https://www.ana.co.jp/guide/terms/dom-conditions-of-carriage/pdf/yakkan260401.pdf' },
  { id: 'yakkan:airdo-dom:2026-10-01', file: 'airdo-dom-261001', kokugaisha: 'ADO', tekiyo: 'ADO', meisho: 'AIRDO 国内旅客運送約款', yuko: '2026-10-01', url: 'https://www.airdo.jp/corporate/info/conditions-of-carriage/files/clausepdf_261001_rev_jp.pdf' },
  { id: 'yakkan:skymark-dom:2024-12-28', file: 'skymark-dom-241228', kokugaisha: 'SKY', tekiyo: 'SKY', meisho: 'スカイマーク 運送約款', yuko: '2024-12-28', url: 'https://www.skymark.co.jp/ja/terms/conditions_carriage_20241228.pdf' },
  { id: 'yakkan:solaseed-dom:2025-04-28', file: 'solaseed-dom-250428', kokugaisha: 'SNJ', tekiyo: 'SNJ', meisho: 'ソラシドエア 国内旅客運送約款', yuko: '2025-04-28', url: 'https://www.solaseedair.jp/corporate/pdf/yakkan_bunsho_20250428.pdf' },
  { id: 'yakkan:starflyer-dom:2026-05-19', file: 'starflyer-dom-260519', kokugaisha: 'SFJ', tekiyo: 'SFJ', meisho: 'スターフライヤー 国内旅客運送約款', yuko: '2026-05-19', url: 'https://www.starflyer.jp/rules/pdf/covenant_260519.pdf' },
];

export const KISEI = [
  { id: 'kisei:eu-261-2004', meisho: 'Regulation (EC) No 261/2004 (denied boarding, cancellation, long delay)', kubun: 'eu-regulation', shiko: '2005-02-17', chiiki: 'EU', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32004R0261', file: 'eu261.html' },
  { id: 'kisei:montreal-1999', meisho: 'Montreal Convention 1999 (Convention for the Unification of Certain Rules for International Carriage by Air)', kubun: 'treaty', shiko: '2003-11-04', chiiki: 'world', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:22001A0718(01)', file: 'montreal.html' },
  { id: 'kisei:us-14cfr-250', meisho: '14 CFR Part 250 Oversales (denied boarding compensation)', kubun: 'us-cfr', chiiki: 'US', url: 'https://www.ecfr.gov/current/title-14/part-250', file: 'cfr14-250.xml' },
  { id: 'kisei:us-14cfr-254', meisho: '14 CFR Part 254 Domestic baggage liability', kubun: 'us-cfr', chiiki: 'US', url: 'https://www.ecfr.gov/current/title-14/part-254', file: 'cfr14-254.xml' },
  { id: 'kisei:us-14cfr-259', meisho: '14 CFR Part 259 Enhanced protections for airline passengers (tarmac delay, customer service)', kubun: 'us-cfr', chiiki: 'US', url: 'https://www.ecfr.gov/current/title-14/part-259', file: 'cfr14-259.xml' },
  { id: 'kisei:us-14cfr-260', meisho: '14 CFR Part 260 Refunds for airline fare and ancillary service fees', kubun: 'us-cfr', chiiki: 'US', url: 'https://www.ecfr.gov/current/title-14/part-260', file: 'cfr14-260.xml' },
  { id: 'kisei:jp-koku-ho', meisho: '航空法（昭和27年法律第231号）', kubun: 'jp-law', shiko: '1952-07-15', kaisei: '2025-12-01', chiiki: 'JP', url: 'https://laws.e-gov.go.jp/law/327AC0000000231', file: 'kokuho.json' },
];
/** 航空法 articles kept: definitions, licensing, safety management, fares, 運送約款 approval, business plans, foreign carriers. */
export const KOKUHO_JO = /^(1|2|100|101|103|103-2|104|105|106|107|107-2|108|109|111-4|111-6|112|113|119|120|126|127|128|129|129-2|129-3|130|131|131-2)$/;

/** Japanese carriers covered in depth (Murakumo extraction from public Wikipedia articles, checked against the text). */
export const JP_DEEP: Record<string, { ja: string; pages: string[] }> = {
  ANA: { ja: '全日本空輸', pages: ['ja:全日本空輸', 'en:All Nippon Airways fleet', 'ja:ANAマイレージクラブ', 'ja:ANAカード'] },
  AKX: { ja: 'ANAウイングス', pages: ['ja:ANAウイングス', 'en:ANA Wings'] }, AJX: { ja: 'エアージャパン', pages: ['ja:エアージャパン', 'en:Air Japan'] },
  APJ: { ja: 'Peach Aviation', pages: ['ja:Peach Aviation', 'en:Peach Aviation'] }, SKY: { ja: 'スカイマーク', pages: ['ja:スカイマーク', 'en:Skymark Airlines'] },
  JJP: { ja: 'ジェットスター・ジャパン', pages: ['ja:ジェットスター・ジャパン', 'en:Jetstar Japan'] }, SFJ: { ja: 'スターフライヤー', pages: ['ja:スターフライヤー', 'en:StarFlyer'] },
  ADO: { ja: 'AIRDO', pages: ['ja:AIRDO', 'en:Air Do'] }, SNJ: { ja: 'ソラシドエア', pages: ['ja:ソラシドエア', 'en:Solaseed Air'] },
  TZP: { ja: 'ZIPAIR Tokyo', pages: ['ja:ZIPAIR Tokyo', 'en:Zipair Tokyo'] }, SJO: { ja: 'スプリング・ジャパン', pages: ['ja:スプリング・ジャパン', 'en:Spring Japan'] },
  FDA: { ja: 'フジドリームエアラインズ', pages: ['ja:フジドリームエアラインズ', 'en:Fuji Dream Airlines'] }, IBX: { ja: 'アイベックスエアラインズ', pages: ['ja:アイベックスエアラインズ', 'en:Ibex Airlines'] },
  ORC: { ja: 'オリエンタルエアブリッジ', pages: ['ja:オリエンタルエアブリッジ', 'en:Oriental Air Bridge'] }, AHX: { ja: '天草エアライン', pages: ['ja:天草エアライン', 'en:Amakusa Airlines'] },
  TOK: { ja: 'トキエア', pages: ['ja:トキエア', 'en:Toki Air'] }, CUK: { ja: '新中央航空', pages: ['ja:新中央航空'] },
};

export interface RawDirs { raw: string; out: string }

type Draft = { bunrui: string; yoshi: string; suchi: string | null };
/** Accepted Murakumo drafts from one or more batch ledgers, keyed by item id. */
export function readLedgers(files: string[]): Map<string, any> {
  const m = new Map<string, any>();
  for (const f of files) if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const x = JSON.parse(line);
    if (x.ok && x.json) m.set(x.id, { ...x.json, _node: x.node, _tokens: x.tokens, _ms: x.ms });
  }
  return m;
}

const suchiText = (v: unknown) => (v === null || v === undefined ? null : Array.isArray(v) ? v.join(' / ') : String(v)) || null;

function articleRows(doc: string, arts: Article[], drafts: Map<string, any>) {
  return arts.map((a, i) => {
    const dr = drafts.get(`jo:${doc}:${a.jo}`) as Draft | undefined;
    return { jo: a.jo, junban: i + 1, midashi: a.midashi || null, bassui: excerpt(a.text), textSha256: sha256(a.text), bunrui: dr?.bunrui ?? null, yoshi: dr?.yoshi ?? null, suchi: suchiText(dr?.suchi) };
  });
}

export function kaiseki({ raw, out }: RawDirs, ledgers: string[]) {
  fs.mkdirSync(out, { recursive: true });
  const R = (p: string) => path.join(raw, p);
  const write = (name: string, v: unknown) => fs.writeFileSync(path.join(out, name), JSON.stringify(v, null, 0).replace(/\},\{/g, '},\n{') + '\n');
  const drafts = readLedgers(ledgers);

  // Registry
  const { airlines, stats } = buildRegistry({ wdAirlines: JSON.parse(fs.readFileSync(R('wd-airlines.json'), 'utf8')), wdTypes: JSON.parse(fs.readFileSync(R('wd-types.json'), 'utf8')), airlinesDat: fs.readFileSync(R('airlines.dat'), 'utf8'), routesDat: fs.readFileSync(R('routes.dat'), 'utf8'), countriesCsv: fs.readFileSync(R('countries.csv'), 'utf8') });

  // Airports referenced by hubs and by Japanese routes
  const ap = parseCsv(fs.readFileSync(R('airports.csv'), 'utf8'));
  const byIdent = new Map(ap.map((a) => [a.ident, a]));
  const byIcao = new Map<string, any>(), byIata = new Map<string, any>();
  for (const a of ap) { if (a.icao_code) byIcao.set(a.icao_code, a); if (a.gps_code && !byIcao.has(a.gps_code)) byIcao.set(a.gps_code, a); if (a.iata_code && (!byIata.has(a.iata_code) || a.type === 'large_airport')) byIata.set(a.iata_code, a); }
  const resolve = (code: string) => (code.length === 4 ? byIdent.get(code) ?? byIcao.get(code) : byIata.get(code)) ?? null;
  const used = new Set<string>();
  const hubOut: Record<string, string[]> = {};
  for (const a of airlines) {
    const hs = a.hubs.map(resolve).filter(Boolean).map((x: any) => x.ident);
    a.hubs = [...new Set(hs)];
    for (const h of a.hubs) used.add(h);
    hubOut[a.key] = a.hubs;
  }
  const jp = airlines.filter((a) => a.kuni === 'JP');
  const jpIds = new Map(jp.filter((a) => a.openflights).map((a) => [a.openflights!, a.key]));
  const koro: any[] = [];
  for (const r of parseDat(fs.readFileSync(R('routes.dat'), 'utf8'))) {
    const key = r[1] ? jpIds.get(r[1]) : undefined; if (!key) continue;
    const from = resolve(r[2] ?? ''), to = resolve(r[4] ?? '');
    if (!from || !to) continue;
    used.add(from.ident); used.add(to.ident);
    koro.push({ k: key, f: from.ident, t: to.ident, c: r[6] === 'Y', s: Number(r[7] ?? 0), e: (r[8] ?? '').trim() });
  }
  // Hubs named by the Murakumo extraction of the Japanese carriers (IATA codes only).
  for (const [id, v] of drafts) if (id.startsWith('kokugaisha:')) for (const h of v.hubs ?? []) { const a = /^[A-Z]{3}$/.test(String(h)) ? resolve(String(h)) : null; if (a) used.add(a.ident); }
  const kuko = [...used].sort().map((id) => { const a = byIdent.get(id)!; return { ident: id, iata: a.iata_code || null, icao: a.icao_code || a.gps_code || null, namae: a.name, type: a.type, iso: a.iso_country, toshi: a.municipality || null, lat: Number(a.latitude_deg), lon: Number(a.longitude_deg) }; });

  write('kuni.json', parseCsv(fs.readFileSync(R('countries.csv'), 'utf8')).map((c) => ({ code: c.code, name: c.name, continent: c.continent, keywords: c.keywords })));
  write('kokugaisha.json', airlines.map((a) => ({ ...a, kishu: a.kishu.join(' ') })));
  write('kuko.json', kuko);
  write('koro-jp.json', koro);

  // Loyalty programs (Wikidata)
  const ffp = new Map<string, any>();
  for (const x of JSON.parse(fs.readFileSync(R('wd-ffp.json'), 'utf8')).results.bindings) {
    const q = x.p.value.split('/').pop();
    const e = ffp.get(q) ?? { q, meisho: x.pLabel?.value, ja: x.jaLabel?.value ?? null, op: new Map<string, string>(), inc: x.inc?.value?.slice(0, 10) ?? null, web: x.web?.value ?? null };
    if (x.op) e.op.set(x.op.value.split('/').pop(), x.opLabel?.value);
    ffp.set(q, e);
  }
  write('mile-program.json', [...ffp.values()].map((e) => ({ ...e, op: [...e.op.keys()] })));

  // Financial figures (Wikidata quantities, latest point in time per airline and property; SEC companyfacts for US carriers)
  const PROPS: Record<string, string> = { P2139: 'uriage', P2295: 'junrieki', P3362: 'eigyo-rieki', P2403: 'soshisan', P1128: 'jugyoin' };
  const fin = new Map<string, any>();
  for (const x of JSON.parse(fs.readFileSync(R('wd-fin.json'), 'utf8')).results.bindings) {
    const q = x.a.value.split('/').pop(), p = x.p.value.split('/').pop(), t = x.t?.value?.slice(0, 10) ?? null;
    const k = `${q}:${p}`; const cur = fin.get(k);
    if (!cur || (t ?? '') > (cur.t ?? '')) fin.set(k, { q, komoku: PROPS[p], v: Number(x.v.value), tsuka: x.unitLabel?.value ?? null, t });
  }
  const sec: any[] = [];
  const SEC_T: Record<string, string> = { DAL: 'DAL', UAL: 'UAL', AAL: 'AAL', LUV: 'SWA', ALK: 'ASA', JBLU: 'JBU' };
  if (fs.existsSync(R('sec'))) for (const f of fs.readdirSync(R('sec'))) {
    const t = f.replace('.json', ''); const j = JSON.parse(fs.readFileSync(R(`sec/${f}`), 'utf8'));
    const best = new Map<string, any>();
    for (const [tag, komoku] of [['Revenues', 'uriage'], ['RevenueFromContractWithCustomerExcludingAssessedTax', 'uriage'], ['NetIncomeLoss', 'junrieki'], ['OperatingIncomeLoss', 'eigyo-rieki'], ['Assets', 'soshisan']] as const) {
      const units = j.facts?.['us-gaap']?.[tag]?.units?.USD; if (!units) continue;
      // Annual 10-K values only: a flow covers a full year (>= 350 days); a balance (Assets) is the year-end value.
      const year = (u: any) => komoku === 'soshisan' || (u.start && (Date.parse(u.end) - Date.parse(u.start)) / 86_400_000 >= 350);
      for (const u of units) if (u.form === '10-K' && year(u)) { const cur = best.get(komoku); if (!cur || u.end > cur.end || (u.end === cur.end && u.filed > cur.filed)) best.set(komoku, { ...u, tag }); }
    }
    for (const [komoku, u] of best) sec.push({ k: SEC_T[t], cik: String(j.cik).padStart(10, '0'), entity: j.entityName, komoku, v: u.val, end: u.end, fy: Number(u.end.slice(0, 4)), accn: u.accn, tag: u.tag });
  }
  write('zaimu.json', { wikidata: [...fin.values()], sec });

  // 運送約款 and regulations
  const yak = YAKKAN.map((y) => {
    const txt = fs.readFileSync(R(`yakkan/${y.file}.txt`), 'utf8');
    const arts = parseYakkan(txt);
    const pdf = R(`yakkan/${y.file}.pdf`);
    return { ...y, pdfSha256: fs.existsSync(pdf) ? sha256(fs.readFileSync(pdf)) : null, jo: articleRows(y.id, arts, drafts) };
  });
  write('unso-yakkan.json', yak);
  const kisei = KISEI.map((k) => {
    const f = R(`reg/${k.file}`);
    const body = fs.readFileSync(f, 'utf8');
    let arts: Article[];
    if (k.file.endsWith('.html')) arts = parseEurLex(body);
    else if (k.file.endsWith('.xml')) arts = parseCfr(body);
    else arts = parseEgovLaw(JSON.parse(body).law_full_text).filter((a) => KOKUHO_JO.test(a.jo));
    return { ...k, sha256: sha256(body), jo: articleRows(k.id, arts, drafts) };
  });
  write('kisei.json', kisei);

  // Murakumo extractions (alliances, EU Air Safety List, Japanese carriers): drafts, checked later against the source text
  const keep: Record<string, any> = {};
  for (const [id, v] of drafts) if (!id.startsWith('jo:')) keep[id] = checkExtraction(id, structuredClone(v), (lang, title) => wikiText(raw, lang, title));
  write('murakumo-extract.json', keep);

  // Fleet tables of the English Wikipedia articles, parsed deterministically (preferred over the drafts).
  const fleet: Record<string, { page: string; rows: ReturnType<typeof parseWikiFleet> }> = {};
  for (const [code, d] of Object.entries(JP_DEEP)) for (const p of d.pages.filter((x) => x.startsWith('en:'))) {
    const rows = parseWikiFleet(wikiText(raw, 'en', p.slice(3)));
    if (rows.length && !fleet[code]) fleet[code] = { page: p.slice(3), rows };
  }
  write('fleet-table.json', fleet);

  // Sources: Wikipedia revisions
  const wiki: any[] = [];
  for (const f of fs.readdirSync(R('wiki')).sort()) { const j = JSON.parse(fs.readFileSync(R(`wiki/${f}`), 'utf8')); if (j.revid) wiki.push({ lang: j.lang, title: j.resolved, revid: String(j.revid), sha256: sha256(j.wikitext) }); }
  write('wiki-revid.json', wiki);

  return { stats, kuko: kuko.length, koro: koro.length, ffp: ffp.size, fin: fin.size, sec: sec.length, yakkan: yak.map((y) => [y.id, y.jo.length, y.jo.filter((j) => j.yoshi).length]), kisei: kisei.map((k) => [k.id, k.jo.length, k.jo.filter((j) => j.yoshi).length]), extracts: Object.keys(keep).length };
}

function wikiText(raw: string, lang: string, title: string): string {
  const f = path.join(raw, 'wiki', `${lang}--${title.replace(/[\/ ]/g, '_')}.json`);
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')).wikitext ?? '') : '';
}

const flat = (x: string) => x.normalize('NFKC').replace(/[\s,，]/g, '');
/**
 * Deterministic check of a Murakumo extraction against the source wikitext: a row is `_checked` only when
 * its key strings (and its number, if any) occur in the text. Unchecked rows stay hypotheses.
 */
export function checkExtraction(id: string, v: any, text: (lang: string, title: string) => string): any {
  const pagesOf = (code: string) => (code === 'ANAHD' ? ['ja:ANAホールディングス'] : JP_DEEP[code]?.pages ?? []);
  if (id.startsWith('kokugaisha:')) {
    const t = flat(pagesOf(id.split(':')[1]).map((p) => { const [l, ...r] = p.split(':'); return text(l, r.join(':')); }).join('\n'));
    const model = (k: string) => (flat(k).match(/[A-Z]{0,3}\d{2,3}(?:-\d{1,4}|[A-Z]{1,3})?/g) ?? [flat(k)]).every((m) => t.includes(m));
    for (const f of v.fleet ?? []) f._checked = model(String(f.kishu)) && (f.kisu === null || f.kisu === undefined || t.includes(String(f.kisu)));
    v._kurasuChecked = Object.fromEntries((v.kurasu ?? []).map((c: string) => [c, t.includes(flat(c))]));
    for (const z of v.zaimu ?? []) { const n = Number(z.kingaku); z._checked = Number.isFinite(n) && [n / 1e8, n / 1e6, n / 1e3, n].some((x) => Number.isInteger(Math.round(x * 10) / 10) && (t.includes(String(Math.round(x))) || t.includes(String(Math.round(x * 10) / 10)))); }
  } else if (id.startsWith('domei:')) {
    const t = flat(text('en', { star: 'Star Alliance', skyteam: 'SkyTeam', oneworld: 'Oneworld' }[id.split(':')[1] as 'star'] ?? ''));
    for (const m of v.members ?? []) m._checked = t.includes(flat(String(m.name)));
  } else if (id.startsWith('anzen:')) {
    const t = flat(text('en', 'List of airlines banned in the European Union'));
    for (const r of v.rows ?? []) r._checked = t.includes(flat(String(r.airline ?? r.kuni)));
  }
  return v;
}
