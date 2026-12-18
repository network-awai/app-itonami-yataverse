// The world airline registry of codex:koku-sekai-ontology-sql: Wikidata (CC0) joined with OpenFlights
// (ODbL) and OurAirports (public domain). `kaiseki` turns the cached downloads into the compact JSON under
// ontology/koku-sekai/; this module does the join so the result is reproducible from the same files.
//
// Key: `kokugaisha:<ICAO>` when the airline has a 3-letter ICAO designator, else `kokugaisha:<IATA>`, the
// same as #427 (kokugaisha:JAL). Designators are reused over time, so when two airlines share one, the
// operating one (or the one Wikidata knows, or the larger OpenFlights row) keeps the plain key and the
// others get `kokugaisha:<code>:<wikidata Q-id | of<OpenFlights id>>`.
import { parseCsv, parseDat } from './koku-sekai-parse.mts';

export const REGIONS = ['AS', 'EU', 'NA', 'SA', 'AF', 'OC', 'XX'] as const;
export type Region = (typeof REGIONS)[number];

export interface Airline {
  key: string; namae: string; namaeJa: string | null; iata: string | null; icao: string | null; call: string | null;
  kuni: string | null; chiiki: Region; katsudo: boolean | null; setsuritsu: string | null; haishi: string | null;
  wikidata: string | null; openflights: string | null; domei: string[]; oya: string | null; oyaMei: string | null;
  hubs: string[]; web: string | null; shubetsu: string[]; joujou: string | null; jugyoin: number | null; koroSu: number; kishu: string[];
  src: 'wikidata+openflights' | 'wikidata' | 'openflights';
}

const IATA = /^[A-Z0-9]{2}$/, ICAO = /^[A-Z]{3}$/;
const v = (b: any, k: string): string | null => b[k]?.value ?? null;
const qid = (u: string | null) => (u ? u.replace('http://www.wikidata.org/entity/', '') : null);

export function countryIndex(countriesCsv: string) {
  const rows = parseCsv(countriesCsv);
  const byName = new Map<string, { code: string; continent: string }>();
  const byCode = new Map<string, string>();
  // Official names first; a keyword never overrides a name (Paracel Islands lists "China" as a keyword).
  for (const r of rows) { byCode.set(r.code, r.continent); byName.set(r.name.trim().toLowerCase(), { code: r.code, continent: r.continent }); }
  for (const r of rows) for (const n of (r.keywords ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) if (!byName.has(n)) byName.set(n, { code: r.code, continent: r.continent });
  // OpenFlights country names that differ from OurAirports.
  const alias: Record<string, string> = { 'united states': 'US', 'south korea': 'KR', 'north korea': 'KP', 'russia': 'RU', 'iran': 'IR', 'syria': 'SY', 'vietnam': 'VN', 'laos': 'LA', 'burma': 'MM', 'myanmar': 'MM', 'czech republic': 'CZ', 'macedonia': 'MK', 'moldova': 'MD', 'tanzania': 'TZ', 'bolivia': 'BO', 'venezuela': 'VE', 'ivory coast': 'CI', "cote d'ivoire": 'CI', 'congo (kinshasa)': 'CD', 'congo (brazzaville)': 'CG', 'democratic republic of the congo': 'CD', 'republic of the congo': 'CG', 'hong kong sar of china': 'HK', 'hong kong': 'HK', 'macau': 'MO', 'macao': 'MO', 'taiwan': 'TW', 'brunei': 'BN', 'cape verde': 'CV', 'east timor': 'TL', 'swaziland': 'SZ', 'micronesia': 'FM', 'netherlands antilles': 'CW', 'palestine': 'PS', 'kyrgyzstan': 'KG', 'libya': 'LY', 'united kingdom': 'GB', 'south sudan': 'SS', 'bahamas': 'BS', 'gambia': 'GM', 'virgin islands': 'VI', 'british virgin islands': 'VG' };
  const iso = (name: string | null): string | null => {
    if (!name) return null;
    const n = name.trim().toLowerCase();
    return alias[n] ?? byName.get(n)?.code ?? null;
  };
  const region = (code: string | null): Region => {
    const c = code ? byCode.get(code) : undefined;
    return c === 'AS' || c === 'EU' || c === 'AF' || c === 'OC' ? c : c === 'NA' ? 'NA' : c === 'SA' ? 'SA' : 'XX';
  };
  return { iso, region };
}

export interface RegistryInput { wdAirlines: any; wdTypes: any; airlinesDat: string; routesDat: string; countriesCsv: string }

export function buildRegistry(inp: RegistryInput): { airlines: Airline[]; stats: Record<string, number> } {
  const { iso, region } = countryIndex(inp.countriesCsv);
  // Wikidata, one entry per Q-id.
  const wd = new Map<string, any>();
  for (const b of inp.wdAirlines.results.bindings) {
    const q = qid(v(b, 'a'))!;
    const e = wd.get(q) ?? { q, namae: v(b, 'aLabel'), ja: null, iata: new Set<string>(), icao: new Set<string>(), call: null, cc: null, inc: null, dis: null, ally: new Set<string>(), oya: null, oyaMei: null, hubs: new Set<string>(), web: null, types: new Set<string>(), stock: null, emp: null };
    if (v(b, 'jaLabel')) e.ja = v(b, 'jaLabel');
    if (v(b, 'iata') && IATA.test(v(b, 'iata')!)) e.iata.add(v(b, 'iata'));
    if (v(b, 'icao') && ICAO.test(v(b, 'icao')!)) e.icao.add(v(b, 'icao'));
    e.call ??= v(b, 'call'); e.cc ??= v(b, 'cc'); e.web ??= v(b, 'web');
    if (v(b, 'inc')) e.inc = !e.inc || v(b, 'inc')! < e.inc ? v(b, 'inc') : e.inc;
    if (v(b, 'dis')) e.dis = v(b, 'dis');
    if (v(b, 'allyLabel')) e.ally.add(v(b, 'allyLabel'));
    if (v(b, 'parent')) { e.oya = qid(v(b, 'parent')); e.oyaMei = v(b, 'parentLabel'); }
    const hub = v(b, 'hubIcao') ?? v(b, 'hubIata');
    if (hub) e.hubs.add(hub);
    wd.set(q, e);
  }
  for (const b of inp.wdTypes.results.bindings) {
    const e = wd.get(qid(v(b, 'a'))!); if (!e) continue;
    if (v(b, 'tLabel')) e.types.add(v(b, 'tLabel'));
    if (v(b, 'stockLabel')) e.stock = `${v(b, 'stockLabel')}${v(b, 'ticker') ? ':' + v(b, 'ticker') : ''}`;
    if (v(b, 'emp')) e.emp = Math.round(Number(v(b, 'emp')));
  }
  // OpenFlights routes: count and aircraft types per airline id.
  const routes = new Map<string, { n: number; kishu: Set<string> }>();
  for (const r of parseDat(inp.routesDat)) {
    const id = r[1]; if (!id) continue;
    const x = routes.get(id) ?? { n: 0, kishu: new Set<string>() };
    x.n++; for (const k of (r[8] ?? '').trim().split(/\s+/).filter(Boolean)) x.kishu.add(k);
    routes.set(id, x);
  }
  const of = parseDat(inp.airlinesDat).filter((r) => r[0] && Number(r[0]) > 0).map((r) => ({ id: r[0]!, namae: r[1]!, iata: r[3] && IATA.test(r[3]) ? r[3] : null, icao: r[4] && ICAO.test(r[4]) ? r[4] : null, call: r[5] || null, country: r[6], active: r[7] === 'Y' }))
    .filter((r) => r.iata || r.icao);

  // Join OpenFlights to Wikidata: by ICAO, else by IATA within the same country.
  const wdByIcao = new Map<string, any[]>(), wdByIata = new Map<string, any[]>();
  for (const e of wd.values()) { for (const c of e.icao) (wdByIcao.get(c) ?? wdByIcao.set(c, []).get(c)!).push(e); for (const c of e.iata) (wdByIata.get(c) ?? wdByIata.set(c, []).get(c)!).push(e); }
  const pairedWd = new Set<string>();
  const out: Airline[] = [];
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const r of of) {
    const cc = iso(r.country);
    let cands = r.icao ? wdByIcao.get(r.icao) ?? [] : [];
    if (!cands.length && r.iata) cands = (wdByIata.get(r.iata) ?? []).filter((e: any) => e.cc && e.cc === cc && !e.icao.size);
    const e = cands.find((x: any) => !pairedWd.has(x.q) && norm(x.namae ?? '') === norm(r.namae)) ?? cands.find((x: any) => !pairedWd.has(x.q) && (x.cc === cc || !cc));
    if (e) pairedWd.add(e.q);
    const rt = routes.get(r.id);
    out.push(merge(e, r, cc ?? e?.cc ?? null, rt));
  }
  for (const e of wd.values()) if (!pairedWd.has(e.q) && (e.icao.size || e.iata.size)) out.push(merge(e, null, e.cc, undefined));

  function merge(e: any, r: any, cc: string | null, rt: { n: number; kishu: Set<string> } | undefined): Airline {
    const icao = r?.icao ?? (e ? [...e.icao][0] ?? null : null), iata = r?.iata ?? (e ? [...e.iata][0] ?? null : null);
    // Dissolved in Wikidata wins; else the OpenFlights flag (as of its last update); else unknown.
    const katsudo: boolean | null = e?.dis ? false : r?.active || (rt?.n ?? 0) > 0 ? true : r && !e ? false : null;
    return {
      key: icao ?? iata!, namae: e?.namae && !/^Q\d+$/.test(e.namae) ? e.namae : r?.namae ?? e?.namae, namaeJa: e?.ja ?? null, iata, icao, call: e?.call ?? r?.call ?? null,
      kuni: cc, chiiki: region(cc), katsudo, setsuritsu: e?.inc?.slice(0, 10) ?? null, haishi: e?.dis?.slice(0, 10) ?? null,
      wikidata: e?.q ?? null, openflights: r?.id ?? null, domei: e ? [...e.ally].sort() : [], oya: e?.oya ?? null, oyaMei: e?.oyaMei ?? null, hubs: e ? [...e.hubs].sort() : [],
      web: e?.web ?? null, shubetsu: e ? [...e.types].filter((t: string) => /airline|carrier/.test(t)).sort() : [], joujou: e?.stock ?? null, jugyoin: e?.emp ?? null,
      koroSu: rt?.n ?? 0, kishu: rt ? [...rt.kishu].sort() : [], src: e && r ? 'wikidata+openflights' : e ? 'wikidata' : 'openflights',
    };
  }

  // Resolve designator collisions.
  const score = (a: Airline) => (a.katsudo === true ? 4 : a.katsudo === null ? 2 : 0) + (a.wikidata ? 1 : 0) + Math.min(1, a.koroSu / 1000);
  const groups = new Map<string, Airline[]>();
  for (const a of out) (groups.get(a.key) ?? groups.set(a.key, []).get(a.key)!).push(a);
  for (const [k, g] of groups) {
    g.sort((x, y) => score(y) - score(x) || y.koroSu - x.koroSu || String(x.wikidata ?? x.openflights).localeCompare(String(y.wikidata ?? y.openflights)));
    g.forEach((a, i) => { a.key = i === 0 ? k : `${k}:${a.wikidata ?? 'of' + a.openflights}`; });
  }
  out.sort((x, y) => x.key.localeCompare(y.key));
  const stats = { wikidata: wd.size, openflights: of.length, joined: pairedWd.size, total: out.length, active: out.filter((a) => a.katsudo === true).length, collisions: [...groups.values()].filter((g) => g.length > 1).length };
  return { airlines: out, stats };
}
