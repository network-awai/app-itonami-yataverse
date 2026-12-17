#!/usr/bin/env node
// MUFGカード リボ規約 + JAL group ontology CLI (codex:mufg-jal-ontology-sql).
//
//   node scripts/ribo-jal.mts kaiseki --kiyaku-2023 F.html --kiyaku-2026 F.html --dest-wiki F.wiki --airports airports.csv
//        parse cached public pages into ontology/ribo-jal/*.json (excerpts <= 125 chars, numbers, hashes; no full text)
//   node scripts/ribo-jal.mts kotoba [--check]        write / check ontology/ribo-jal/ribo-jal.kotoba
//   node scripts/ribo-jal.mts build                   facts -> two verified snapshots (kiyaku, jal) in the local store (HEAD)
//   node scripts/ribo-jal.mts sql "<SQL>" [...] [--snapshot kiyaku|jal] [--live] [--cid CID] [--json]
//   node scripts/ribo-jal.mts publish                 upload both HEAD snapshot CARs to https://yataverse.com (B2)
//   node scripts/ribo-jal.mts probe [--out FILE]      run the documented example queries live and record the rows
//   node scripts/ribo-jal.mts payoff --date 2026-12-20 --zandaka 100000 --nenritsu 15 [--chien 0]
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { koroIata } from '../src/jal-hokan.mts';
import { jalZentaiFacts } from '../src/jal-zentai.mts';
import { LIVE_URL, MANIFEST_SCHEMA, OBJECT_TYPES, RiboJalStore, SNAPSHOTS, SNAPSHOT_ID, buildSnapshot, danglingLinks, linkCount, partition, riboJalSqlLive, riboJalSqlLocal, toKotoba, type Fact, type SnapshotName } from '../src/ribo-jal.mts';
import { parseKiyakuHtml, toKiyakuData } from '../src/ribo-kiyaku-parse.mts';
import { DATA_DIR, KIYAKU_2023, KIYAKU_2026, NICOS, RETRIEVED_AT, payoff, riboKiyakuFacts } from '../src/ribo-kiyaku.mts';

process.removeAllListeners('warning');
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const KOTOBA = path.join(DATA_DIR, 'ribo-jal.kotoba');

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); if (['json', 'live', 'check'].includes(k)) flags[k] = true; else flags[k] = argv[++i] ?? ''; }
    else pos.push(a);
  }
  return { pos, flags };
}

export function snapshotFacts(): Record<SnapshotName, Fact[]> { return partition(riboKiyakuFacts(), jalZentaiFacts()); }

/** Example queries documented in docs/ribo-jal-ontology-sql.md; `probe` runs them live. */
export const EXAMPLES: { name: string; snapshot: SnapshotName; sql: string }[] = [
  { name: 'which articles govern prepayment (繰上返済)', snapshot: 'kiyaku', sql: `SELECT kiyakuJoId, midashi, yoshi FROM KiyakuJo WHERE kiyakuId = '${KIYAKU_2023}' AND bunrui = 'kuriage-hensai' AND level = 'jo' ORDER BY jo` },
  { name: 'prepayment channels and their governing articles', snapshot: 'kiyaku', sql: `SELECT burando, kubun, channel, hoho, tani, kanrenJo FROM KuriageHensai ORDER BY burando, kubun, channel` },
  { name: 'flagged MUFGカード vs NICOSカード conflicts', snapshot: 'kiyaku', sql: `SELECT topic, mufgSetsumei, nicosSetsumei, juyodo FROM Mujun ORDER BY juyodo` },
  { name: 'payoff for 2026-12-20 at 15.00% on a placeholder balance of 100,000 yen', snapshot: 'kiyaku', sql: `SELECT h.kijunBi, h.kaishiBi, h.nissu, s.kiyakuId, s.riboNenritsu, FLOOR(100000 * 15.0 / 100 * h.nissu / 365) AS hiwariTesuryo, 100000 + FLOOR(100000 * 15.0 / 100 * h.nissu / 365) AS kansaiGaku FROM HiwariKikan h JOIN KansaiShiki s ON s.kiyakuId = '${KIYAKU_2023}' WHERE h.kijunBi = '2026-12-20'` },
  { name: 'payoff for 2026-12-20 at each Kiyaku rate', snapshot: 'kiyaku', sql: `SELECT s.kiyakuId, s.riboNenritsu, h.nissu, FLOOR(100000 * s.riboNenritsu / 100 * h.nissu / 365) AS hiwariTesuryo, 100000 + FLOOR(100000 * s.riboNenritsu / 100 * h.nissu / 365) AS kansaiGaku FROM KansaiShiki s JOIN HiwariKikan h ON h.kijunBi = '2026-12-20' ORDER BY s.kiyakuId` },
  { name: 'late damages (第112条) by version', snapshot: 'kiyaku', sql: `SELECT kiyakuId, jokyo, go, shiharaiHoshiki, nenritsu, shoteiRitsu FROM ChienSongaikin WHERE go = 3 ORDER BY kiyakuId, jokyo` },
  { name: 'what changed between 2023-04 and 2026-10 in リボ-related articles', snapshot: 'kiyaku', sql: `SELECT jo, midashi, kaiteiSa, yoshi FROM KiyakuJo WHERE kiyakuId = '${KIYAKU_2026}' AND level = 'jo' AND riboKanren = true AND kaiteiSa = 'henkou' ORDER BY jo` },
  { name: 'リボ rate in force for a payoff on 2026-12-20 (MUFGカード brand), and the payoff on a placeholder 100,000 yen', snapshot: 'kiyaku', sql: `SELECT h.kijunBi, h.jikaiShiharaiBi, h.nissu, r.nenritsu, r.kaishiSeikyuTsuki, r.shuryoSeikyuTsuki, FLOOR(100000 * r.nenritsu / 100 * h.nissu / 365) AS hiwariTesuryo, 100000 + FLOOR(100000 * r.nenritsu / 100 * h.nissu / 365) AS kansaiGaku FROM HiwariKikan h JOIN TesuryoRitsuRireki r ON r.burando = 'mufg' AND r.shiharaiHoshiki = 'ribo' AND r.kaishiBi <= h.jikaiShiharaiBi AND r.shuryoBi >= h.jikaiShiharaiBi WHERE h.kijunBi = '2026-12-20'` },
  { name: 'リボ and 分割 fee-rate history (MUFGカード brand)', snapshot: 'kiyaku', sql: `SELECT shiharaiHoshiki, kaisu, nenritsu, hyakuEnAtari, kaishiSeikyuTsuki, shuryoSeikyuTsuki, kizonZandakaTekiyo FROM TesuryoRitsuRireki WHERE burando = 'mufg' ORDER BY shiharaiHoshiki, kaisu, kaishiBi` },
  { name: 'JAL aircraft by type', snapshot: 'jal', sql: `SELECT kishuMei, zaiseki, chumon, gokei, haichi FROM Kishu ORDER BY zaiseki DESC` },
  { name: 'JALカード issued by 三菱UFJニコス, with the governing 規約', snapshot: 'jal', sql: `SELECT c.meisho, c.burando, c.nenkaihi, j.meisho AS hakkosha, k.meisho AS kiyaku, k.han FROM JalKado c JOIN Jigyosha j ON j.jigyoshaId = c.hakkoshaId LEFT JOIN Kiyaku k ON k.kiyakuId = c.kiyakuId WHERE c.hakkoshaId = '${NICOS}' ORDER BY c.nenkaihi DESC` },
  { name: 'JAL group airlines', snapshot: 'jal', sql: `SELECT k.icaoCode, k.iataCode, j.meisho, j.shusshiHiritsu, j.kikiSu, k.domei FROM Kokugaisha k JOIN Jigyosha j ON j.jigyoshaId = k.jigyoshaId WHERE j.jalGroup = true AND k.katsudoChu = true ORDER BY j.shusshiHiritsu DESC` },
  { name: 'JAL domestic network', snapshot: 'jal', sql: `SELECT u.iataCode, u.namae, s.kubun FROM Shuko s JOIN Kuko u ON u.kukoId = s.kukoId WHERE s.kokusai = false AND s.kubun != 'shuryo' ORDER BY u.iataCode` },
  { name: 'fleet held by each group company on 2025-03-31 (有価証券報告書)', snapshot: 'jal', sql: `SELECT j.meisho, k.kishuMei, k.kisu, k.leaseKisu, k.zasekiSu FROM KitaiHoyu k JOIN Jigyosha j ON j.jigyoshaId = k.jigyoshaId ORDER BY j.meisho, k.kisu DESC` },
  { name: 'group-carrier routes per airline', snapshot: 'jal', sql: `SELECT kokugaishaId, COUNT(*) AS rosenSu FROM Koro GROUP BY kokugaishaId ORDER BY rosenSu DESC` },
  { name: 'routes from Okinawa/Naha with airport names', snapshot: 'jal', sql: `SELECT r.koroId, a.namae AS tochaku, r.kisetsu, r.codeshare FROM Koro r JOIN Kuko a ON a.kukoId = r.tochakuKukoId WHERE r.shuppatsuIata = 'OKA' ORDER BY r.koroId` },
  { name: 'international booking classes and JMB accrual (hypothesis)', snapshot: 'jal', sql: `SELECT y.kurasu, z.meisho AS kyabin, y.jmbSekisanRitsu FROM YoyakuKurasu y JOIN ZasekiKurasu z ON z.kurasuId = y.kurasuId ORDER BY y.jmbSekisanRitsu DESC, y.kurasu` },
  { name: '運送約款 and their legal basis in 航空法', snapshot: 'jal', sql: `SELECT y.meisho, y.tekiyoJigyosha, y.honbunShutoku, h.jo, h.midashi, h.yoshi FROM Yakkan y JOIN HoreiKonkyo h ON h.horeiJoId = y.konkyoHoreiJoId` },
  { name: 'JAL Pay operator, JALカード and other mile/finance companies', snapshot: 'jal', sql: `SELECT meisho, shusshiHiritsu, bikou FROM Jigyosha WHERE jigyoshaId IN ('jigyosha:jal-payment-port', 'jigyosha:jalcard', 'jigyosha:jal-mileage-bank', 'jigyosha:jal-sbi-fintech', 'jigyosha:jal-capital', 'jigyosha:loyalty-marketing')` },
  { name: 'JALカード by 三菱UFJニコス with fees incl. tax and boarding bonuses', snapshot: 'jal', sql: `SELECT meisho, nenkaihiZeikomi, kazokuZeikomi, shonendoMuryo, nyukaiBonus, maitoshiBonus, tojoBonusRitsu, mileRitsu FROM JalKado WHERE nenkaihiZeikomi IS NOT NULL ORDER BY nenkaihiZeikomi DESC` },
  { name: 'lounges at Haneda and Narita (hypothesis)', snapshot: 'jal', sql: `SELECT l.meisho, k.iataCode, l.basho, l.zasekiSu, l.ryokin, l.eigyoJikan FROM Raunji l JOIN Kuko k ON k.kukoId = l.kukoId ORDER BY k.iataCode` },
  { name: 'sources that refused automated access', snapshot: 'jal', sql: `SELECT url, status FROM Shutten WHERE status = 'blocked-403' ORDER BY url` },
];

function printTable(rows: Record<string, unknown>[]) {
  if (!rows.length) { process.stdout.write('(no rows)\n'); return; }
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const w = cols.map((c) => Math.min(60, Math.max(c.length, ...rows.map((r) => cell(r[c]).length))));
  const line = (xs: string[]) => xs.map((x, i) => x.slice(0, w[i]).padEnd(w[i])).join(' | ');
  process.stdout.write(line(cols) + '\n' + w.map((n) => '-'.repeat(n)).join('-+-') + '\n');
  for (const r of rows) process.stdout.write(line(cols.map((c) => cell(r[c]))) + '\n');
}

function snapshotCid(store: RiboJalStore, name: SnapshotName): string {
  const head = store.head();
  if (!head) throw new Error('ribo-jal: no snapshot yet (run build)');
  const cid = store.getManifest(head).snapshots?.[name];
  if (!cid) throw new Error(`ribo-jal: no ${name} snapshot in ${head}`);
  return cid;
}

const rowsOf = (res: any): Record<string, unknown>[] => res?.result?.rows ?? res?.rows ?? [];

function kaisekiDest(wikiPath: string, csvPath: string) {
  const w = fs.readFileSync(wikiPath, 'utf8');
  const table = w.slice(w.indexOf('==Destinations=='), w.indexOf('==References=='));
  const link = (x: string) => { const m = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(x); return m ? { target: m[1].trim(), text: (m[2] ?? m[1]).trim() } : { target: x.trim(), text: x.trim() }; };
  let country = '', countryLeft = 0, city = '', cityLeft = 0;
  const out: Record<string, unknown>[] = [];
  for (const r of table.split(/\n\|-\s*\n/).slice(1)) {
    const line = r.split('\n').filter((l) => l.startsWith('|') && !l.startsWith('|}')).map((l, k) => (k === 0 ? l : '|' + l)).join('');
    if (!line) continue;
    const cells = line.slice(1).split('||').map((c) => c.trim());
    const rs = (c: string) => { const m = /rowspan="?(\d+)"?\s*\|(.*)$/.exec(c); return m ? { n: Number(m[1]), v: m[2] } : { n: 1, v: c }; };
    let i = 0, have = cells.length;
    if (countryLeft <= 0 || have >= 5) { const x = rs(cells[i++]); country = link(x.v).text; countryLeft = x.n; have--; }
    if (cityLeft <= 0 || have >= 4) { const x = rs(cells[i++]); city = link(x.v).text; cityLeft = x.n; }
    const ap = link(cells[i++] ?? '');
    const notes = (cells[i++] ?? '').replace(/align=center\|/, '').replace(/\{\{Terminated[^}]*\}\}/i, 'Terminated').replace(/\{\{Airline hub\}\}/i, 'Hub').replace(/\{\{Airline focus\}\}/i, 'Focus city')
      .replace(/\{\{Coming soon\|([^}]*)\}\}/i, 'Future: $1').replace(/\{\{[^}]*\}\}/g, '').replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, '').replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').trim();
    countryLeft--; cityLeft--;
    out.push({ country, city, airport: ap.text, wiki: ap.target, notes });
  }
  const lines = fs.readFileSync(csvPath, 'utf8').split('\n');
  const head = lines[0].split(',').map((h) => h.replace(/"/g, ''));
  const row = (l: string) => { const a: string[] = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { a.push(cur); cur = ''; } else cur += ch; } a.push(cur); const o: Record<string, string> = {}; head.forEach((h, k) => (o[h] = a[k] ?? '')); return o; };
  const dec = (x: string) => { try { return decodeURIComponent(x); } catch { return x; } };
  const byWiki = new Map<string, Record<string, string>>(), byName = new Map<string, Record<string, string>>(), byIdent = new Map<string, Record<string, string>>();
  for (const l of lines.slice(1)) { if (!l) continue; const o = row(l); byIdent.set(o.ident, o); byName.set(o.name.toLowerCase(), o); if (o.wikipedia_link) byWiki.set(dec(o.wikipedia_link.replace(/^https?:\/\/en\.wikipedia\.org\/wiki\//, '')).replace(/_/g, ' ').toLowerCase(), o); }
  // Airports whose Wikipedia title differs from OurAirports' link (checked by hand on 2026-12-17).
  const MANUAL: Record<string, string> = { 'Cairns Airport': 'YBCS', 'Rio de Janeiro/Galeão International Airport': 'SBGL', 'São Paulo/Guarulhos International Airport': 'SBGR', 'Netaji Subhas Chandra Bose International Airport': 'VECC', 'Soekarno–Hatta International Airport': 'WIII', 'Milan Malpensa Airport': 'LIMC', 'Misawa Airport': 'RJSM', 'Tokachi–Obihiro Airport': 'RJCB', 'Itami Airport': 'RJOO', 'Haneda Airport': 'RJTT', 'Beirut–Rafic Hariri International Airport': 'OLBA', 'Auckland Airport': 'NZAA', 'Mactan–Cebu International Airport': 'RPVM', 'Changi Airport': 'WSSS', 'Songshan Airport': 'RCSS', 'Taoyuan International Airport': 'RCTP' };
  const missing: string[] = [];
  for (const o of out) {
    const a = (MANUAL[o.airport as string] ? byIdent.get(MANUAL[o.airport as string]) : undefined) ?? byWiki.get(String(o.wiki).toLowerCase()) ?? byName.get(String(o.airport).toLowerCase());
    if (!a) { missing.push(String(o.airport)); continue; }
    Object.assign(o, { ident: a.ident, iata: a.iata_code || null, icao: a.icao_code || a.gps_code || null, iso: a.iso_country, municipality: a.municipality, lat: Number(a.latitude_deg), lon: Number(a.longitude_deg), type: a.type });
  }
  if (missing.length) throw new Error(`ribo-jal: airports without an OurAirports match: ${missing.join(', ')}`);
  return out;
}

async function kaiseki(flags: Record<string, string | boolean>) {
  const versions = [
    { file: flags['kiyaku-2023'], kiyakuId: KIYAKU_2023, han: '2023年4月版', kaiteiBi: '2023-04-01', sourceUrl: 'https://www.cr.mufg.jp/member/rule/revision/terms/mufgcard/index_02.html', out: 'kiyaku-mufg-2023-04.json', meisho: 'MUFGカード個人会員規約（Visa・Mastercard・JCB会員用）' },
    { file: flags['kiyaku-2026'], kiyakuId: KIYAKU_2026, han: '2026年10月30日版', kaiteiBi: '2026-10-30', sourceUrl: 'https://www.cr.mufg.jp/member/rule/mufgcard/agreement.html', out: 'kiyaku-mufg-2026-10.json', meisho: '【A】個人会員規約（三菱UFJニコス）' },
  ];
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const v of versions) {
    if (!v.file) continue;
    const html = fs.readFileSync(String(v.file), 'utf8');
    const p = parseKiyakuHtml(html);
    const data = await toKiyakuData(p, { kiyakuId: v.kiyakuId, jigyoshaId: NICOS, meisho: v.meisho, han: v.han, kaiteiBi: v.kaiteiBi, sourceUrl: v.sourceUrl, retrievedAt: RETRIEVED_AT, htmlSha256: crypto.createHash('sha256').update(html).digest('hex'), baseUrl: v.sourceUrl });
    fs.writeFileSync(path.join(DATA_DIR, v.out), JSON.stringify(data, null, 1) + '\n');
    process.stderr.write(`ribo-jal: ${v.out}: ${data.jo.length} 条, ${data.jo.reduce((a, j) => a + j.ko.length, 0)} 項, ${data.jo.reduce((a, j) => a + j.ko.reduce((b, k) => b + k.go.length, 0), 0)} 号\n`);
  }
  if (flags['dest-wiki'] && flags.airports) {
    const dest = kaisekiDest(String(flags['dest-wiki']), String(flags.airports));
    fs.writeFileSync(path.join(DATA_DIR, 'jal-shuko.json'), JSON.stringify(dest, null, 1) + '\n');
    process.stderr.write(`ribo-jal: jal-shuko.json: ${dest.length} airports\n`);
  }
  if (flags.airports) {
    // Airports of the group-carrier routes, by IATA code, from OurAirports (public domain).
    const lines = fs.readFileSync(String(flags.airports), 'utf8').split('\n');
    const head = lines[0].split(',').map((h) => h.replace(/"/g, ''));
    const row = (l: string) => { const a: string[] = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { a.push(cur); cur = ''; } else cur += ch; } a.push(cur); const o: Record<string, string> = {}; head.forEach((h, k) => (o[h] = a[k] ?? '')); return o; };
    const want = new Set(koroIata());
    const found = new Map<string, Record<string, unknown>>();
    for (const l of lines.slice(1)) {
      if (!l) continue;
      const o = row(l);
      if (!want.has(o.iata_code) || found.has(o.iata_code) || /closed/.test(o.type)) continue;
      found.set(o.iata_code, { ident: o.ident, iata: o.iata_code, icao: o.icao_code || o.gps_code || null, namae: o.name, shubetsu: o.type, kuni: o.iso_country, toshi: o.municipality, ido: Number(o.latitude_deg), keido: Number(o.longitude_deg) });
    }
    const missing = [...want].filter((x) => !found.has(x));
    if (missing.length) throw new Error(`ribo-jal: route airports without an OurAirports match: ${missing.join(', ')}`);
    const rows = [...found.values()].sort((a, b) => String(a.iata).localeCompare(String(b.iata)));
    fs.writeFileSync(path.join(DATA_DIR, 'jal-kuko-hokan.json'), JSON.stringify(rows, null, 1) + '\n');
    process.stderr.write(`ribo-jal: jal-kuko-hokan.json: ${rows.length} airports\n`);
  }
}

function coverage(facts: Fact[]) {
  const counts: Record<string, number> = {};
  for (const f of facts) { const t = f.id.slice(0, f.id.indexOf(':')); counts[t] = (counts[t] ?? 0) + 1; }
  const sources = new Set<string>();
  for (const f of facts) for (const u of String(f.sourceUrl ?? '').split(' ')) if (u) sources.add(u);
  const hyp = facts.filter((f) => f.jotai === 'hypothesis').length, conflict = facts.filter((f) => f.jotai === 'conflict').length;
  return { objects: facts.length, links: linkCount(facts), sources: sources.size, hypothesis: hyp, conflict, counts };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = parse(rest);
  const store = new RiboJalStore(flags.store ? String(flags.store) : undefined);
  switch (cmd) {
    case 'kaiseki': return kaiseki(flags);
    case 'kotoba': {
      const text = toKotoba();
      if (flags.check) {
        const cur = fs.existsSync(KOTOBA) ? fs.readFileSync(KOTOBA, 'utf8') : '';
        if (cur !== text) { process.stderr.write(`ribo-jal: ${path.relative(ROOT, KOTOBA)} is stale; run node scripts/ribo-jal.mts kotoba\n`); process.exit(1); }
        process.stdout.write('ribo-jal: kotoba up to date\n');
      } else { fs.writeFileSync(KOTOBA, text); process.stdout.write(`ribo-jal: wrote ${path.relative(ROOT, KOTOBA)}\n`); }
      return;
    }
    case 'build': {
      const parts = snapshotFacts();
      const snapshots = {} as Record<SnapshotName, string>;
      const report: Record<string, unknown> = {};
      for (const name of SNAPSHOTS) {
        const facts = parts[name];
        const dangling = danglingLinks(facts);
        if (dangling.length) throw new Error(`ribo-jal: ${name}: ${dangling.length} dangling links, e.g. ${JSON.stringify(dangling.slice(0, 3))}`);
        const snap = buildSnapshot(facts, `${SNAPSHOT_ID}.${name}`);
        store.putCar(snap.basisCid, snap.carBytes);
        snapshots[name] = snap.basisCid;
        report[name] = { basisCid: snap.basisCid, carBytes: snap.carBytes.length, ...coverage(facts), stats: snap.stats };
      }
      // Coverage counts each object once: the copied link targets are not new objects.
      const cov = coverage([...riboKiyakuFacts(), ...jalZentaiFacts()]);
      const cid = store.putManifest({ schema: MANIFEST_SCHEMA, at: new Date().toISOString(), prev: store.head(), snapshots, counts: cov.counts, links: cov.links, sources: cov.sources, published: null });
      process.stdout.write(JSON.stringify({ manifestCid: cid, objectTypes: OBJECT_TYPES.length, total: cov, snapshots: report }, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2) + '\n');
      return;
    }
    case 'sql': {
      if (!pos.length) throw new Error('usage: ribo-jal sql "<SQL>" ["<SQL>" ...] [--snapshot kiyaku|jal] [--live] [--cid CID]');
      const cid = (flags.cid as string) || snapshotCid(store, (flags.snapshot as SnapshotName) || 'kiyaku');
      const snap = flags.live ? null : store.load(cid);
      for (const q of pos) {
        const res: any = flags.live ? await riboJalSqlLive(cid, q) : riboJalSqlLocal(snap!, q);
        const rows = rowsOf(res);
        if (flags.json) process.stdout.write(JSON.stringify({ query: q, basisCid: cid, live: !!flags.live, rowCount: rows.length, rows }, null, 2) + '\n');
        else { process.stdout.write(`> ${q}\n`); printTable(rows); process.stdout.write(`(${rows.length} rows; ${flags.live ? `live ${LIVE_URL}` : 'local'}; basis ${cid})\n\n`); }
      }
      return;
    }
    case 'publish': {
      const head = store.head();
      if (!head) throw new Error('ribo-jal: no snapshot yet (run build)');
      const m = store.getManifest(head);
      const receipts: Record<string, unknown> = {}, receiptCids: Record<string, string | null> = {};
      for (const name of SNAPSHOTS) {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', store.carPath(m.snapshots[name])], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`ribo-jal: car-put ${name} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
        const receipt = JSON.parse(r.stdout);
        receipts[name] = { basisCid: m.snapshots[name], roots: receipt.roots, blocks: receipt.blocks, verified: receipt.verified, receiptCid: receipt.receiptCid ?? null };
        receiptCids[name] = receipt.receiptCid ?? null;
      }
      const at = new Date().toISOString();
      const cid = store.putManifest({ ...m, at, prev: head, published: { url: LIVE_URL, receiptCids, at } });
      process.stdout.write(JSON.stringify({ manifestCid: cid, snapshots: receipts }, null, 2) + '\n');
      return;
    }
    case 'probe': {
      const results = [];
      for (const ex of EXAMPLES) {
        const cid = snapshotCid(store, ex.snapshot);
        const t = Date.now();
        try {
          const res = await riboJalSqlLive(cid, ex.sql);
          const rows = rowsOf(res);
          results.push({ name: ex.name, snapshot: ex.snapshot, basisCid: cid, sql: ex.sql, rowCount: rows.length, ms: Date.now() - t, sample: rows.slice(0, 5) });
          process.stdout.write(`ok   ${String(rows.length).padStart(4)} rows  ${ex.name}\n`);
        } catch (e: any) {
          results.push({ name: ex.name, snapshot: ex.snapshot, basisCid: cid, sql: ex.sql, error: String(e?.message ?? e) });
          process.stdout.write(`FAIL ${ex.name}: ${e?.message ?? e}\n`);
        }
      }
      const out = { probedAt: new Date().toISOString(), url: `${LIVE_URL}/ontology/sql`, snapshots: store.getManifest(store.head()!).snapshots, results };
      if (flags.out) fs.writeFileSync(String(flags.out), JSON.stringify(out, null, 2) + '\n');
      if (results.some((r: any) => r.error || !r.rowCount)) process.exitCode = 1;
      return;
    }
    case 'payoff': {
      process.stdout.write(JSON.stringify(payoff({ date: String(flags.date), zandaka: Number(flags.zandaka), nenritsu: Number(flags.nenritsu), miharaiChien: flags.chien ? Number(flags.chien) : 0 }), null, 2) + '\n');
      return;
    }
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { process.stderr.write(`ribo-jal: ${e?.message ?? e}\n`); process.exit(1); });
