// Facts of codex:koku-sekai-ontology-sql, built from ontology/koku-sekai/*.json (see src/koku-sekai-kaiseki.mts).
import fs from 'node:fs';
import path from 'node:path';
import { countryIndex, REGIONS, type Airline } from './koku-sekai-registry.mts';
import { KISEI, YAKKAN } from './koku-sekai-kaiseki.mts';
import { DATA_DIR, P, RETRIEVED_AT, closeOver, fact, typeOf, type Fact } from './koku-sekai.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const SRC = {
  wikidata: 'https://query.wikidata.org/sparql',
  openflightsAirlines: 'https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat',
  openflightsRoutes: 'https://raw.githubusercontent.com/jpatokal/openflights/master/data/routes.dat',
  ourairports: 'https://davidmegginson.github.io/ourairports-data/airports.csv',
  secCompanyFacts: 'https://data.sec.gov/api/xbrl/companyfacts/',
  euAsl: 'https://transport.ec.europa.eu/transport-modes/air/aviation-safety/eu-air-safety-list_en',
};
export const HAN = { wikidata: 'Wikidata 2026-12-17', openflights: 'OpenFlights routes.dat 2014-06 / airlines.dat 2017', ourairports: 'OurAirports 2026-12-17' };
const wikiUrl = (lang: string, title: string) => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;

/** Sources that refused or throttled automated fetches on 2026-12-17. None was retried around the block. */
export const BLOCKED: [url: string, status: string, note: string][] = [
  [SRC.euAsl, 'blocked-429', 'EU Air Safety List page answered HTTP 429 twice; the Wikipedia list (secondary) is used instead'],
  ['https://www.staralliance.com/en/member-airlines', 'blocked-403', 'Star Alliance member page refused automated access'],
  ['https://www.skyteam.com/en/about/members', 'blocked-403', 'SkyTeam member page refused automated access'],
  ['https://www.zipair.net/ja', 'blocked-403', 'ZIPAIR site refused automated access (運送約款 not obtained)'],
  ['https://www.flypeach.com/jp/ja-jp/conditionsofcarriage.aspx', 'timeout', 'Peach site did not answer from the worker (運送約款 not obtained)'],
  ['https://www.jetstar.com/jp/ja/home', 'timeout', 'Jetstar site did not answer from the worker (運送約款 not obtained)'],
  ['https://www.iata.org/en/programs/safety/audit/iosa/registry/', 'redirect-app', 'The IOSA registry is a search application; no public list was fetched'],
];

const read = (dir: string, f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
export const slug = (x: string) => String(x ?? '').normalize('NFKC').toLowerCase().replace(/株式会社|co\.?,? ?ltd\.?|inc\.?/g, '').replace(/[・\s/.,&()（）]+/g, '-').replace(/[^a-z0-9ぁ-んァ-ヶ一-龠ー-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');

/** Card issuers, keyed as in the 金融・法律 ontology (#428) and #427 where the company already exists there. */
const ISSUER: [RegExp, string, string][] = [
  [/三菱UFJニコス|MUFG|DC|NICOS/i, 'mitsubishi-ufj-nicos', '三菱UFJニコス株式会社'], [/三井住友トラスト|ダイナース|Diners/i, 'sumitomo-mitsui-trust-club', '三井住友トラストクラブ株式会社'],
  [/三井住友カード|SMBC|Sumitomo Mitsui Card/i, 'sumitomo-mitsui-card', '三井住友カード株式会社'], [/ジェーシービー|JCB/i, 'jcb', '株式会社ジェーシービー'],
  [/アメリカン・エキスプレス|American Express|AMEX/i, 'american-express', 'アメリカン・エキスプレス'], [/ビューカード|VIEW/i, 'viewcard', '株式会社ビューカード'],
  [/セゾン|Saison/i, 'credit-saison', '株式会社クレディセゾン'], [/楽天/i, 'rakuten-card', '楽天カード株式会社'], [/イオン/i, 'aeon-financial', 'イオンフィナンシャルサービス株式会社'],
  [/北洋|Hokuyo/i, 'hokuyo-bank', '株式会社北洋銀行'], [/エポス/i, 'epos-card', '株式会社エポスカード'], [/オリコ|Orient/i, 'orient-corporation', '株式会社オリエントコーポレーション'],
];
const issuer = (name: string | null): [string, string] | null => {
  if (!name) return null;
  for (const [re, id, mei] of ISSUER) if (re.test(name)) return [id, mei];
  return [slug(name), name];
};

export { JP_DEEP } from './koku-sekai-kaiseki.mts';
import { JP_DEEP } from './koku-sekai-kaiseki.mts';

export interface Built { facts: Fact[]; shards: Record<string, Fact[]>; counts: { airlines: number; active: number; deep: number; byRegion: Record<string, number> } }

export function kokuSekaiFacts(dir = DATA_DIR): Built {
  const out: Fact[] = [];
  const add = (f: Fact) => out.push(f);
  const airlines = read(dir, 'kokugaisha.json') as (Airline & { kishu: string })[];
  const kuko = read(dir, 'kuko.json') as any[];
  const extract = read(dir, 'murakumo-extract.json') as Record<string, any>;
  const fleetTable = read(dir, 'fleet-table.json') as Record<string, { page: string; rows: { kishu: string; kisu: number | null; chumon: number | null }[] }>;
  const wiki = read(dir, 'wiki-revid.json') as { lang: string; title: string; revid: string; sha256: string }[];
  const wikiSrc = (lang: string, title: string) => { const w = wiki.find((x) => x.lang === lang && x.title === title); return { url: wikiUrl(lang, title), han: w ? `rev ${w.revid}` : 'rev unknown' }; };
  const key = new Set(airlines.map((a) => a.key));
  const kid = (k: string) => `kokugaisha:${k}`;
  const q = (x: string) => `"${String(x ?? '').replace(/"/g, '""')}"`;
  const { iso } = countryIndex('code,name,continent,keywords\n' + (read(dir, 'kuni.json') as any[]).map((c) => [c.code, c.name, c.continent, c.keywords].map(q).join(',')).join('\n') + '\n');

  // Sources
  for (const w of wiki) { const u = wikiUrl(w.lang, w.title); add(fact('Shutten', `shutten:${u}`, { shuttenId: `shutten:${u}`, url: u, hyodai: `${w.lang}.wikipedia: ${w.title}`, kubun: 'niji', status: 'ok', revid: w.revid, sha256: w.sha256, ...P(u, `rev ${w.revid}`, 0.9) })); }
  for (const [u, h, k] of [[SRC.wikidata, 'Wikidata Query Service (CC0)', HAN.wikidata], [SRC.openflightsAirlines, 'OpenFlights airlines.dat (ODbL)', HAN.openflights], [SRC.openflightsRoutes, 'OpenFlights routes.dat (ODbL), last updated June 2014', HAN.openflights], [SRC.ourairports, 'OurAirports airports.csv (public domain)', HAN.ourairports], [SRC.secCompanyFacts, 'SEC EDGAR XBRL companyfacts', '10-K']] as const)
    add(fact('Shutten', `shutten:${u}`, { shuttenId: `shutten:${u}`, url: u, hyodai: h, kubun: 'kokai-data', status: 'ok', ...P(u, k, 0.9) }));
  for (const y of YAKKAN) add(fact('Shutten', `shutten:${y.url}`, { shuttenId: `shutten:${y.url}`, url: y.url, hyodai: y.meisho, kubun: 'ichiji', status: 'ok', ...P(y.url, y.yuko, 1) }));
  for (const k of KISEI) add(fact('Shutten', `shutten:${k.url}`, { shuttenId: `shutten:${k.url}`, url: k.url, hyodai: k.meisho, kubun: 'ichiji', status: 'ok', ...P(k.url, k.kaisei ?? k.shiko ?? RETRIEVED_AT, 1) }));
  for (const [u, st, note] of BLOCKED) add(fact('Shutten', `shutten:${u}`, { shuttenId: `shutten:${u}`, url: u, hyodai: u.replace(/^https:\/\//, ''), kubun: 'ichiji', status: st, bikou: note + '。回避はしていない', ...P(u, RETRIEVED_AT, 1, 'blocked') }));

  // Alliances
  const ALLY: Record<string, [string, string, string]> = { star: ['Star Alliance', '1997-05-14', 'Frankfurt am Main'], oneworld: ['oneworld', '1999-02-01', 'New York'], skyteam: ['SkyTeam', '2000-06-22', 'Amstelveen'] };
  const allyId = (label: string) => /star alliance/i.test(label) ? 'star' : /^oneworld$/i.test(label) ? 'oneworld' : /^skyteam$/i.test(label) ? 'skyteam' : null;
  const members = new Map<string, Map<string, { kubun: string; bikou: string | null; obs: boolean }>>();
  const nameIndex = new Map<string, string[]>();
  const norm = (x: string) => String(x ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const a of airlines) for (const n of [a.namae, a.namaeJa].filter(Boolean) as string[]) (nameIndex.get(norm(n)) ?? nameIndex.set(norm(n), []).get(norm(n))!).push(a.key);
  const findAirline = (name: string, iata?: string | null): string | null => {
    const c = (nameIndex.get(norm(name)) ?? []).sort((x, y) => (x.includes(':') ? 1 : 0) - (y.includes(':') ? 1 : 0));
    if (c.length) return iata ? c.find((k) => airlines.find((a) => a.key === k)?.iata === iata) ?? c[0] : c[0];
    if (iata) { const byIata = airlines.filter((a) => a.iata === iata && a.katsudo !== false && !a.key.includes(':')); if (byIata.length === 1) return byIata[0].key; }
    return null;
  };
  const unmatched: string[] = [];
  for (const [id, v] of Object.entries(extract)) {
    if (!id.startsWith('domei:')) continue;
    const ally = id.split(':')[1];
    for (const m of v.members ?? []) {
      const k = findAirline(m.name, m.iata);
      if (!k) { unmatched.push(`${ally}:${m.name}`); continue; }
      const mm = members.get(ally) ?? members.set(ally, new Map()).get(ally)!;
      if (!mm.has(k) || m.kubun === 'member') mm.set(k, { kubun: m.kubun, bikou: [m.parent ? `parent ${m.parent}` : '', m.joined ? `joined ${m.joined}` : '', m.left ? `left ${m.left}` : ''].filter(Boolean).join('; ') || null, obs: true });
    }
  }
  for (const a of airlines) for (const lab of a.domei) {
    const al = allyId(lab); if (!al) continue;
    const mm = members.get(al) ?? members.set(al, new Map()).get(al)!;
    if (!mm.has(a.key)) mm.set(a.key, { kubun: a.katsudo === false ? 'former-member' : 'wikidata-listed', bikou: 'Wikidata P114 (member of); may be an affiliate or a former member', obs: false });
  }
  const allyPage: Record<string, string> = { star: 'Star Alliance', oneworld: 'Oneworld', skyteam: 'SkyTeam' };
  for (const [al, [mei, setsu, honsha]] of Object.entries(ALLY)) {
    const w = wikiSrc('en', allyPage[al]);
    const mm = members.get(al) ?? new Map();
    add(fact('KokuDomei', `domei:${al}`, { domeiId: `domei:${al}`, meisho: mei, setsuritsu: setsu, honsha, kaiinSu: [...mm.values()].filter((x) => x.kubun === 'member').length, bikou: al === 'oneworld' ? 'oneworld.com/members は取得可' : 'メンバーページは自動取得を拒否（403）。Wikipedia を使用', ...P(w.url, w.han, 0.8) }));
    for (const [k, m] of mm) add(fact('DomeiKaiin', `kaiin:${al}:${k}`, { kaiinId: `kaiin:${al}:${k}`, domeiId: `domei:${al}`, kokugaishaId: kid(k), kubun: m.kubun, bikou: m.bikou, ...(m.obs ? P(w.url, w.han, 0.75) : P(SRC.wikidata, HAN.wikidata, 0.6, 'hypothesis')) }));
  }
  const current = new Map<string, [string, string]>();
  for (const [al, mm] of members) for (const [k, m] of mm) if (['member', 'affiliate', 'connecting-partner'].includes(m.kubun) && (!current.has(k) || m.kubun === 'member')) current.set(k, [al, m.kubun]);

  // Airlines (registry), hubs
  const deep = new Set(Object.keys(JP_DEEP).filter((k) => key.has(k)));
  const ap = new Set(kuko.map((x) => x.ident));
  for (const x of kuko) add(fact('Kuko', `kuko:${x.ident}`, { kukoId: `kuko:${x.ident}`, iataCode: x.iata, icaoCode: x.icao, namae: x.namae, shubetsu: x.type, kuni: x.iso, toshi: x.toshi, ido: x.lat, keido: x.lon, ...P(SRC.ourairports, HAN.ourairports, 0.9) }));
  const jpHubs: Record<string, string[]> = {};
  for (const k of deep) {
    const e = extract[`kokugaisha:${k}`];
    for (const h of e?.hubs ?? []) { const id = kuko.find((x) => x.iata === h)?.ident; if (id) (jpHubs[k] ??= []).push(id); }
  }
  for (const a of airlines) {
    const cur = current.get(a.key);
    const src = a.src === 'openflights' ? P(SRC.openflightsAirlines, HAN.openflights, 0.6) : P(SRC.wikidata, HAN.wikidata, a.src === 'wikidata' ? 0.75 : 0.8);
    const lcc = a.shubetsu.includes('low-cost airline') ? true : null;
    const hubs = [...new Set([...(a.hubs ?? []), ...(jpHubs[a.key] ?? [])])].filter((h) => ap.has(h));
    add(fact('Kokugaisha', kid(a.key), { kokugaishaId: kid(a.key), iataCode: a.iata, icaoCode: a.icao, namae: a.namae, namaeJa: a.namaeJa ?? JP_DEEP[a.key]?.ja, yobidashiFugo: a.call, kuni: a.kuni, chiiki: a.chiiki, katsudoChu: a.katsudo,
      setsuritsu: a.setsuritsu, haishi: a.haishi, domei: cur?.[0] ?? null, domeiKubun: cur?.[1] ?? null, oyaMei: a.oyaMei, oyaWikidataId: a.oya, shubetsu: a.shubetsu.join(', ') || null, lcc, joujou: a.joujou, jugyoinSu: a.jugyoin,
      koroSu: a.koroSu || null, kishuCodes: a.kishu || null, habuSu: hubs.length || null, wikidataId: a.wikidata, openflightsId: a.openflights, website: a.web, fukasa: deep.has(a.key) ? 'deep' : 'registry', ...src }));
    for (const h of hubs) add(fact('Habu', `habu:${a.key}:${h}`, { habuId: `habu:${a.key}:${h}`, kokugaishaId: kid(a.key), kukoId: `kuko:${h}`, kubun: 'hub', ...((a.hubs ?? []).includes(h) ? P(SRC.wikidata, HAN.wikidata, 0.75) : P(wikiSrc('ja', JP_DEEP[a.key].ja).url, wikiSrc('ja', JP_DEEP[a.key].ja).han, 0.6, 'hypothesis')) }));
  }

  // Japanese routes (OpenFlights 2014)
  const seenKoro = new Set<string>();
  for (const r of read(dir, 'koro-jp.json') as any[]) {
    const id = `koro:${r.k}:${r.f}-${r.t}`;
    if (seenKoro.has(id)) continue; seenKoro.add(id);
    add(fact('Koro', id, { koroId: id, kokugaishaId: kid(r.k), shuppatsuKukoId: `kuko:${r.f}`, tochakuKukoId: `kuko:${r.t}`, kyodoUnko: r.c, keiyuSu: r.s, kishu: r.e || null, ...P(SRC.openflightsRoutes, HAN.openflights, 0.4, 'hypothesis') }));
  }

  // Loyalty programs (Wikidata) linked to the operating airline
  const qToKey = new Map(airlines.filter((a) => a.wikidata).map((a) => [a.wikidata!, a.key]));
  const programs = read(dir, 'mile-program.json') as any[];
  for (const p of programs) {
    const op = (p.op as string[]).map((q) => qToKey.get(q)).find(Boolean) ?? null;
    add(fact('MileProgram', `program:${p.q}`, { programId: `program:${p.q}`, meisho: p.meisho, kokugaishaId: op ? kid(op) : null, wikidataId: p.q, setsuritsu: p.inc, website: p.web, ...P(SRC.wikidata, HAN.wikidata, 0.75) }));
  }
  const programFor = (k: string) => programs.find((p) => (p.op as string[]).some((q) => qToKey.get(q) === k));

  // Japanese carriers in depth
  const jig = new Map<string, Fact>();
  const jigyosha = (id: string, meisho: string, shubetsu: string, src: ReturnType<typeof P>, extra: Record<string, unknown> = {}) => { if (!jig.has(id)) { const f = fact('Jigyosha', `jigyosha:${id}`, { jigyoshaId: `jigyosha:${id}`, meisho, shubetsu, ...extra, ...src }); jig.set(id, f); add(f); } return `jigyosha:${id}`; };
  for (const k of deep) {
    const e = extract[`kokugaisha:${k}`]; if (!e) continue;
    const page = wikiSrc('ja', JP_DEEP[k].ja);
    const conf = (checked: boolean) => (checked ? P(page.url, page.han, 0.7) : P(page.url, page.han, 0.5, 'hypothesis'));
    const table = fleetTable[k];
    if (table) { const w = wikiSrc('en', table.page); for (const f of table.rows) { const id = `kishu:${k}:${slug(f.kishu)}`; if (!out.some((x) => x.id === `Kishu:${id}`)) add(fact('Kishu', id, { kishuId: id, kokugaishaId: kid(k), kishuMei: f.kishu, kisu: f.kisu, chumon: f.chumon, ...P(w.url, w.han, 0.8) })); } }
    for (const f of table ? [] : e.fleet ?? []) {
      const id = `kishu:${k}:${slug(f.kishu)}`;
      if (out.some((x) => x.id === `Kishu:${id}`)) continue;
      add(fact('Kishu', id, { kishuId: id, kokugaishaId: kid(k), kishuMei: f.kishu, kisu: num(f.kisu), chumon: num(f.chumon), zasekiHaichi: f.seki ?? null, kijunBi: f.kijun ?? null, ...conf(!!f._checked) }));
    }
    for (const c of new Set<string>(e.kurasu ?? [])) add(fact('ZasekiKurasu', `kurasu:${k}:${slug(c)}`, { kurasuId: `kurasu:${k}:${slug(c)}`, kokugaishaId: kid(k), meisho: c, ...conf(!!e._kurasuChecked?.[c]) }));
    let programId: string | null = programFor(k) ? `program:${programFor(k).q}` : null;
    const ml = e.mileage;
    if (ml?.program) {
      if (!programId) { programId = `program:${slug(ml.program)}`; if (!out.some((x) => x.id === `MileProgram:${programId}`)) add(fact('MileProgram', programId, { programId, meisho: ml.program, kokugaishaId: kid(k), yukoKigen: str(ml.yukoKigen), sekisan: str(ml.sekisan), ...conf(false) })); }
      else { const f = out.find((x) => x.id === `MileProgram:${programId}`)!; f.yukoKigen ??= str(ml.yukoKigen); f.sekisan ??= str(ml.sekisan); }
      (ml.tiers ?? []).forEach((t: any, i: number) => { const id = `${programId}:${slug(String(t.name))}`; if (!out.some((x) => x.id === `MileJoutai:${id}`)) add(fact('MileJoutai', id, { joutaiId: id, programId, meisho: String(t.name), junjo: i + 1, joken: str(t.joken), ...conf(false) })); });
    }
    const cards = [...(e.cards ?? []), ...(extract[`kokugaisha-cards:${k}`]?.cards ?? []), ...(extract[`kokugaisha-mileage:${k}`]?.cards ?? [])].filter((c) => c?.meisho);
    for (const c of cards) {
      const iss = issuer(c.hakkosha);
      const hid = iss ? jigyosha(iss[0], iss[1], 'card', conf(false)) : null;
      const id = `kado:${k}:${slug(c.meisho)}`;
      if (out.some((x) => x.id === `TeikeiKado:${id}`)) continue;
      add(fact('TeikeiKado', id, { kadoId: id, meisho: c.meisho, kokugaishaId: kid(k), programId, hakkoshaId: hid, hakkoshaMei: iss?.[1] ?? null, burando: c.burando ?? null, nenkaihi: num(c.nenkaihi), mileRitsu: c.mileRitsu ?? null, ...conf(false) }));
    }
    for (const z of e.zaimu ?? []) {
      if (num(z.kingaku) === null) continue;
      const id = `zaimu:${k}:${slug(String(z.kessanKi ?? 'unknown'))}:${slug(z.komoku)}`;
      if (!out.some((x) => x.id === `Zaimu:${id}`)) add(fact('Zaimu', id, { zaimuId: id, kokugaishaId: kid(k), kessanKi: z.kessanKi ?? null, komoku: z.komoku, kingaku: Number(z.kingaku), tsuka: 'JPY', ...conf(!!z._checked) }));
    }
  }
  // ANA Holdings
  const anahd = extract['kokugaisha:ANAHD'];
  if (anahd) {
    const page = wikiSrc('ja', 'ANAホールディングス');
    const hd = jigyosha('ana-holdings', 'ANAホールディングス株式会社', 'koku-mochikabu', P(page.url, page.han, 0.8), { eiMeisho: 'ANA Holdings Inc.', kuni: 'JP', joujou: '東証プライム 9202', wikidataId: 'Q11189379' });
    for (const k of ['ANA', 'AKX', 'AJX', 'APJ']) { const f = out.find((x) => x.id === `Kokugaisha:${kid(k)}`); if (f) f.jigyoshaId = hd; }
    for (const z of anahd.zaimu ?? []) { if (num(z.kingaku) === null) continue; const id = `zaimu:ana-holdings:${slug(String(z.kessanKi ?? 'unknown'))}:${slug(z.komoku)}`; if (!out.some((x) => x.id === `Zaimu:${id}`)) add(fact('Zaimu', id, { zaimuId: id, jigyoshaId: hd, kessanKi: z.kessanKi ?? null, komoku: z.komoku, kingaku: Number(z.kingaku), tsuka: 'JPY', ...P(page.url, page.han, z._checked ? 0.7 : 0.5, z._checked ? 'observed' : 'hypothesis') })); }
  }

  // Financial figures: Wikidata and SEC
  const fin = read(dir, 'zaimu.json');
  for (const z of fin.wikidata) {
    const k = qToKey.get(z.q); if (!k || z.komoku === 'jugyoin') continue;
    const id = `zaimu:${k}:${z.t?.slice(0, 4) ?? 'unknown'}:${z.komoku}`;
    if (!out.some((x) => x.id === `Zaimu:${id}`)) add(fact('Zaimu', id, { zaimuId: id, kokugaishaId: kid(k), kessanKi: z.t, komoku: z.komoku, kingaku: z.v, tsuka: z.tsuka, bikou: 'Wikidata の最新の時点の値', ...P(SRC.wikidata, HAN.wikidata, 0.65) }));
  }
  for (const z of fin.sec) {
    if (!key.has(z.k)) continue;
    const id = `zaimu:${z.k}:FY${z.fy}:${z.komoku}:sec`;
    const u = `${SRC.secCompanyFacts}CIK${z.cik}.json`;
    if (!out.some((x) => x.id === `Zaimu:${id}`)) add(fact('Zaimu', id, { zaimuId: id, kokugaishaId: kid(z.k), kessanKi: z.end, komoku: z.komoku, kingaku: z.v, tsuka: 'USD', bikou: `${z.entity} 10-K ${z.accn} us-gaap:${z.tag}`, ...P(u, `10-K FY${z.fy}`, 0.95) }));
  }

  // EU Air Safety List (Wikipedia, secondary; the Commission page throttled automated access)
  const asl = wikiSrc('en', 'List of airlines banned in the European Union');
  for (const [id, v] of Object.entries(extract)) {
    if (!id.startsWith('anzen:')) continue;
    for (const r of v.rows ?? []) {
      const k = r.icao && key.has(r.icao) ? r.icao : r.airline ? findAirline(r.airline) : null;
      const cc = iso(r.kuni) ?? airlines.find((a) => a.key === k)?.kuni ?? null;
      const aid = `anzen:eu-asl:${r.kubun}:${k ?? cc ?? slug(r.kuni)}${r.kubun !== 'annex-a-all-carriers' && !k && r.airline ? ':' + slug(r.airline) : ''}`;
      if (out.some((x) => x.id === `AnzenJotai:${aid}`)) continue;
      add(fact('AnzenJotai', aid, { anzenId: aid, kokugaishaId: k ? kid(k) : null, kuni: cc ?? r.kuni, risuto: 'eu-air-safety-list', kubun: r.kubun, namae: r.airline ?? null, bikou: r.bikou ?? null, ...P(asl.url, asl.han, r._checked ? 0.7 : 0.5, r._checked ? 'observed' : 'hypothesis') }));
    }
  }

  // 運送約款, regulations, and which one governs what
  for (const y of read(dir, 'unso-yakkan.json') as any[]) {
    const k = key.has(y.kokugaisha) ? y.kokugaisha : null;
    add(fact('UnsoYakkan', y.id, { yakkanId: y.id, kokugaishaId: k ? kid(k) : null, tekiyoGaisha: y.tekiyo, meisho: y.meisho, kubun: 'kokunai-ryokaku', yukoBi: y.yuko, url: y.url, pdfSha256: y.pdfSha256, joSu: y.jo.length, konkyoKiseiJoId: 'kisei:jp-koku-ho:106', ...P(y.url, y.yuko, 0.95) }));
    for (const j of y.jo) add(fact('YakkanJo', `${y.id}:${j.jo}`, { yakkanJoId: `${y.id}:${j.jo}`, yakkanId: y.id, jo: j.jo, junban: j.junban, midashi: j.midashi, bassui: j.bassui, yoshi: j.yoshi, yoshiShubetsu: j.yoshi ? 'murakumo-draft' : null, bunrui: j.bunrui, suchi: j.suchi, textSha256: j.textSha256, ...P(y.url, y.yuko, j.yoshi ? 0.8 : 0.95, 'observed') }));
  }
  for (const k of read(dir, 'kisei.json') as any[]) {
    add(fact('Kisei', k.id, { kiseiId: k.id, meisho: k.meisho, kubun: k.kubun, shikoBi: k.shiko ?? null, kaiseiBi: k.kaisei ?? null, chiiki: k.chiiki, url: k.url, joSu: k.jo.length, ...P(k.url, k.kaisei ?? k.shiko ?? RETRIEVED_AT, 0.95) }));
    for (const j of k.jo) add(fact('KiseiJo', `${k.id}:${j.jo}`, { kiseiJoId: `${k.id}:${j.jo}`, kiseiId: k.id, jo: j.jo, junban: j.junban, midashi: j.midashi, bassui: j.bassui, yoshi: j.yoshi, yoshiShubetsu: j.yoshi ? 'murakumo-draft' : null, bunrui: j.bunrui, suchi: j.suchi, textSha256: j.textSha256, ...P(k.url, k.kaisei ?? RETRIEVED_AT, j.yoshi ? 0.8 : 0.95, 'observed') }));
  }
  const yakkanOf = new Map<string, string>();
  for (const y of YAKKAN) for (const c of y.tekiyo.split(',')) yakkanOf.set(c, y.id);
  const TOPICS = ['haraimodoshi', 'henko-torikeshi', 'tenimotsu', 'tojo-kyohi', 'chien-kekko', 'sekinin'];
  const docUrl = (yakkanId: string | null, kiseiId: string | null) => (YAKKAN.find((y) => y.id === yakkanId) ?? KISEI.find((k) => k.id === kiseiId))!.url;
  const rule = (id: string, k: string | null, bin: string, bunrui: string, yakkanId: string | null, kiseiId: string | null, joken: string, conf: number, jotai = 'observed') =>
    add(fact('Tekiyo', id, { tekiyoId: id, kokugaishaId: k ? kid(k) : null, bin, bunrui, yakkanId, kiseiId, joken, ...P(docUrl(yakkanId, kiseiId), 'rule-of-thumb', conf, jotai) }));
  for (const k of [...deep, 'JAL']) for (const t of TOPICS) {
    const y = yakkanOf.get(k);
    rule(`tekiyo:${k}:kokunai:${t}`, key.has(k) ? k : null, 'jp-domestic', t, y ?? null, y ? null : 'kisei:jp-koku-ho', y ? '国内線: この会社の国内旅客運送約款（航空法第106条で認可）' : '国内線: 会社の国内旅客運送約款（本データでは未取得）。認可の根拠は航空法第106条', y ? 0.85 : 0.5, y ? 'observed' : 'hypothesis');
  }
  for (const t of TOPICS) {
    rule(`tekiyo:*:international:${t}`, null, 'international', t, null, 'kisei:montreal-1999', '国際運送（出発地と到着地が締約国）: 死傷・手荷物・遅延の責任はモントリオール条約', t === 'sekinin' || t === 'tenimotsu' || t === 'chien-kekko' ? 0.8 : 0.4, t === 'sekinin' || t === 'tenimotsu' || t === 'chien-kekko' ? 'observed' : 'hypothesis');
    rule(`tekiyo:*:eu:${t}`, null, 'eu-departure-or-eu-carrier-arrival', t, null, 'kisei:eu-261-2004', 'EU域内空港発の便、またはEU航空会社のEU域内空港着の便（Regulation 261/2004 第3条）', ['tojo-kyohi', 'chien-kekko', 'haraimodoshi', 'hosho-kyuyo'].includes(t) ? 0.85 : 0.3, ['tojo-kyohi', 'chien-kekko', 'haraimodoshi'].includes(t) ? 'observed' : 'hypothesis');
    const us = t === 'haraimodoshi' ? 'kisei:us-14cfr-260' : t === 'tojo-kyohi' ? 'kisei:us-14cfr-250' : t === 'tenimotsu' ? 'kisei:us-14cfr-254' : 'kisei:us-14cfr-259';
    rule(`tekiyo:*:us:${t}`, null, 'us-airport', t, null, us, '米国の空港を発着する便（各 Part の Applicability 節による）', 0.7, 'observed');
  }

  return { facts: out, shards: shard(out), counts: { airlines: airlines.length, active: airlines.filter((a) => a.katsudo === true).length, deep: deep.size, byRegion: Object.fromEntries(REGIONS.map((r) => [r, airlines.filter((a) => a.chiiki === r).length])) } };
}
const num = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v)));
const str = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Estimated quads of a fact: one per non-null property plus type and source. */
const quads = (f: Fact) => Object.values(f).filter((v) => v !== null).length;
const LIMIT_FACTS = WORKER_SNAPSHOT_LIMITS.maxFacts * 0.9, LIMIT_QUADS = WORKER_SNAPSHOT_LIMITS.maxQuads * 0.85;
/** A CAR is about 7-8.5 times the JSON size of its facts (facts, RDF quads and indexes); keep headroom under 8 MiB. */
const LIMIT_JSON_BYTES = Math.floor(WORKER_SNAPSHOT_LIMITS.maxBytes / 9.5);

/** Split the facts into shards that each fit the public Worker. A region that is too big is split in halves by key. */
export function shard(all: Fact[]): Record<string, Fact[]> {
  const byId = new Map(all.map((f) => [f.id, f]));
  const T = (...ts: string[]) => all.filter((f) => ts.includes(typeOf(f)));
  const jp = all.filter((f) => (typeOf(f) === 'Kokugaisha' && f.fukasa === 'deep') || ['Kishu', 'ZasekiKurasu', 'MileJoutai', 'TeikeiKado', 'Shutten'].includes(typeOf(f)) || (typeOf(f) === 'Zaimu' && (f.jigyoshaId || all.find((x) => x.id === `Kokugaisha:${f.kokugaishaId}`)?.kuni === 'JP')) || (typeOf(f) === 'Habu' && byId.get(`Kokugaisha:${f.kokugaishaId}`)?.fukasa === 'deep') || (typeOf(f) === 'MileProgram' && byId.get(`Kokugaisha:${f.kokugaishaId}`)?.kuni === 'JP'));
  const out: Record<string, Fact[]> = {
    jp: closeOver(jp, byId),
    'jp-koro': closeOver(T('Koro'), byId),
    kisei: closeOver(T('Kisei', 'KiseiJo', 'UnsoYakkan', 'YakkanJo', 'Tekiyo', 'AnzenJotai'), byId),
    domei: closeOver(T('KokuDomei', 'DomeiKaiin', 'MileProgram'), byId),
    zaimu: closeOver(T('Zaimu'), byId),
  };
  for (const r of REGIONS) {
    const air = all.filter((f) => typeOf(f) === 'Kokugaisha' && f.chiiki === r);
    const ids = new Set(air.map((f) => f.kokugaishaId));
    const rest = all.filter((f) => ['Habu'].includes(typeOf(f)) && ids.has(f.kokugaishaId as string));
    const piece = closeOver([...air, ...rest], byId);
    const fits = (fs: Fact[]) => fs.length <= LIMIT_FACTS && fs.reduce((n, f) => n + quads(f), 0) <= LIMIT_QUADS && fs.reduce((n, f) => n + JSON.stringify(f).length, 0) <= LIMIT_JSON_BYTES;
    if (fits(piece)) { out[`r-${r}`] = piece; continue; }
    // Split by airline key into as many parts as needed.
    const sorted = [...air].sort((x, y) => x.id.localeCompare(y.id));
    for (let n = 2; n <= 8; n++) {
      const size = Math.ceil(sorted.length / n);
      const parts = Array.from({ length: n }, (_v, i) => { const a = sorted.slice(i * size, (i + 1) * size); const s = new Set(a.map((f) => f.kokugaishaId)); return closeOver([...a, ...rest.filter((f) => s.has(f.kokugaishaId as string))], byId); });
      if (parts.every(fits)) { parts.forEach((p, i) => { out[`r-${r}-${i + 1}`] = p; }); break; }
    }
  }
  return out;
}
