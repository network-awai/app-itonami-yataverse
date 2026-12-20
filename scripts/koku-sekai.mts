#!/usr/bin/env node
// World airline ontology CLI (codex:koku-sekai-ontology-sql, item 1231).
//
//   node scripts/koku-sekai.mts kaiseki --raw DIR [--ledger L.jsonl ...]   cached public downloads + Murakumo ledgers -> ontology/koku-sekai/*.json
//   node scripts/koku-sekai.mts murakumo-input --raw DIR --out items.jsonl  build the Murakumo batch (articles, Japanese carriers)
//   node scripts/koku-sekai.mts kotoba [--check]        write / check ontology/koku-sekai/koku-sekai.kotoba
//   node scripts/koku-sekai.mts build                   facts -> verified shard snapshots in the local store (HEAD)
//   node scripts/koku-sekai.mts sql "<SQL>" [--snapshot jp|kisei|domei|r-AS|...] [--live] [--cid CID] [--json]
//   node scripts/koku-sekai.mts publish                 upload every HEAD shard CAR to https://yataverse.com (B2)
//   node scripts/koku-sekai.mts probe [--out FILE]      run the documented example queries live and record the rows
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kokuSekaiFacts } from '../src/koku-sekai-facts.mts';
import { JP_DEEP, KISEI, KOKUHO_JO, YAKKAN, kaiseki } from '../src/koku-sekai-kaiseki.mts';
import { airlineItem, joItem } from '../src/koku-sekai-murakumo.mts';
import { parseCfr, parseEgovLaw, parseEurLex, parseYakkan } from '../src/koku-sekai-parse.mts';
import { DATA_DIR, KokuSekaiStore, LIVE_URL, MANIFEST_SCHEMA, OBJECT_TYPES, SNAPSHOT_ID, buildSnapshot, danglingLinks, linkCount, sqlLive, sqlLocal, toKotoba, typeOf, type Fact } from '../src/koku-sekai.mts';

process.removeAllListeners('warning');
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const KOTOBA = path.join(DATA_DIR, 'koku-sekai.kotoba');

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean | string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); if (['json', 'live', 'check'].includes(k)) flags[k] = true; else if (k === 'ledger') ((flags.ledger as string[] | undefined) ?? (flags.ledger = [] as string[]) as string[]).push(argv[++i]); else flags[k] = argv[++i] ?? ''; }
    else pos.push(a);
  }
  return { pos, flags };
}

/** Example queries documented in docs/koku-sekai-ontology-sql.md; `probe` runs them live. */
export const EXAMPLES: { name: string; snapshot: string; sql: string }[] = [
  { name: 'Star Alliance full members', snapshot: 'domei', sql: `SELECT k.iataCode, k.icaoCode, k.namae, k.kuni FROM DomeiKaiin m JOIN Kokugaisha k ON k.kokugaishaId = m.kokugaishaId WHERE m.domeiId = 'domei:star' AND m.kubun = 'member' ORDER BY k.namae` },
  { name: 'airlines by alliance (members and affiliates)', snapshot: 'domei', sql: `SELECT d.meisho, m.kubun, COUNT(*) AS n FROM DomeiKaiin m JOIN KokuDomei d ON d.domeiId = m.domeiId GROUP BY d.meisho, m.kubun ORDER BY d.meisho, n DESC` },
  { name: 'loyalty programs and their airline', snapshot: 'domei', sql: `SELECT p.meisho, k.namae, k.iataCode FROM MileProgram p JOIN Kokugaisha k ON k.kokugaishaId = p.kokugaishaId ORDER BY p.meisho` },
  { name: 'ANA fleet by type', snapshot: 'jp', sql: `SELECT kishuMei, kisu, chumon, zasekiHaichi, jotai FROM Kishu WHERE kokugaishaId = 'kokugaisha:ANA' ORDER BY kisu DESC` },
  { name: 'fleet of Japanese carriers by type', snapshot: 'jp', sql: `SELECT k.namaeJa, s.kishuMei, s.kisu FROM Kishu s JOIN Kokugaisha k ON k.kokugaishaId = s.kokugaishaId ORDER BY k.namaeJa, s.kisu DESC` },
  { name: 'ANA Mileage Club tiers', snapshot: 'jp', sql: `SELECT t.junjo, t.meisho, t.joken, p.meisho AS program FROM MileJoutai t JOIN MileProgram p ON p.programId = t.programId WHERE p.kokugaishaId = 'kokugaisha:ANA' ORDER BY t.junjo` },
  { name: 'co-brand cards by issuer', snapshot: 'jp', sql: `SELECT j.meisho AS hakkosha, COUNT(*) AS n FROM TeikeiKado c JOIN Jigyosha j ON j.jigyoshaId = c.hakkoshaId GROUP BY j.meisho ORDER BY n DESC` },
  { name: 'Japanese carriers and their hubs', snapshot: 'jp', sql: `SELECT k.namaeJa, u.iataCode, u.namae FROM Habu h JOIN Kokugaisha k ON k.kokugaishaId = h.kokugaishaId JOIN Kuko u ON u.kukoId = h.kukoId ORDER BY k.namaeJa` },
  { name: 'which rule governs refunds for ANA', snapshot: 'kisei', sql: `SELECT t.bin, t.joken, COALESCE(y.meisho, g.meisho) AS bunsho FROM Tekiyo t LEFT JOIN UnsoYakkan y ON y.yakkanId = t.yakkanId LEFT JOIN Kisei g ON g.kiseiId = t.kiseiId WHERE t.bunrui = 'haraimodoshi' AND (t.kokugaishaId = 'kokugaisha:ANA' OR t.kokugaishaId IS NULL) ORDER BY t.bin` },
  { name: 'refund articles of the ANA conditions of carriage', snapshot: 'kisei', sql: `SELECT jo, midashi, yoshi FROM YakkanJo WHERE yakkanId = 'yakkan:ana-dom:2026-04-01' AND bunrui = 'haraimodoshi' ORDER BY junban` },
  { name: 'EU261 compensation and care articles', snapshot: 'kisei', sql: `SELECT jo, midashi, bunrui, suchi FROM KiseiJo WHERE kiseiId = 'kisei:eu-261-2004' ORDER BY junban` },
  { name: 'baggage rules across the five Japanese 運送約款', snapshot: 'kisei', sql: `SELECT y.meisho, j.jo, j.midashi FROM YakkanJo j JOIN UnsoYakkan y ON y.yakkanId = j.yakkanId WHERE j.bunrui = 'tenimotsu' ORDER BY y.meisho, j.junban` },
  { name: 'Asian airlines in the registry by country (top 15, all statuses)', snapshot: 'r-AS', sql: `SELECT kuni, COUNT(*) AS n FROM Kokugaisha WHERE chiiki = 'AS' GROUP BY kuni ORDER BY n DESC LIMIT 15` },
  { name: 'EU Air Safety List rows', snapshot: 'kisei', sql: `SELECT kuni, kubun, namae, jotai FROM AnzenJotai ORDER BY kubun, kuni` },
  { name: 'US airline revenues from SEC 10-K', snapshot: 'zaimu', sql: `SELECT k.namae, z.kessanKi, z.kingaku, z.tsuka FROM Zaimu z JOIN Kokugaisha k ON k.kokugaishaId = z.kokugaishaId WHERE z.komoku = 'uriage' AND z.tsuka = 'USD' ORDER BY z.kingaku DESC` },
  { name: 'sources that refused automated access', snapshot: 'jp', sql: `SELECT url, status FROM Shutten WHERE jotai = 'blocked' ORDER BY url` },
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
const rowsOf = (res: any): Record<string, unknown>[] => res?.result?.rows ?? res?.rows ?? [];

/** Resolve a snapshot name; a region that was split (r-EU-1, r-EU-2) answers to its first part for `r-EU`. */
function snapshotCid(store: KokuSekaiStore, name: string): string {
  const head = store.head();
  if (!head) throw new Error('koku-sekai: no snapshot yet (run build)');
  const snaps = store.getManifest(head).snapshots;
  const cid = snaps[name] ?? snaps[`${name}-1`];
  if (!cid) throw new Error(`koku-sekai: no ${name} snapshot in ${head} (have ${Object.keys(snaps).join(', ')})`);
  return cid;
}

export function coverage(facts: Fact[]) {
  const counts: Record<string, number> = {};
  for (const f of facts) counts[typeOf(f)] = (counts[typeOf(f)] ?? 0) + 1;
  return { objects: facts.length, counts, links: linkCount(facts), sources: new Set(facts.map((f) => f.sourceUrl)).size, hypotheses: facts.filter((f) => f.jotai === 'hypothesis').length };
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const store = new KokuSekaiStore();
  switch (pos.shift()) {
    case 'kaiseki': {
      if (!flags.raw) throw new Error('usage: koku-sekai kaiseki --raw DIR [--ledger L.jsonl ...]');
      process.stdout.write(JSON.stringify(kaiseki({ raw: String(flags.raw), out: DATA_DIR }, (flags.ledger as string[]) ?? []), null, 2) + '\n');
      return;
    }
    case 'murakumo-input': {
      const R = (p: string) => path.join(String(flags.raw), p);
      const items = [];
      for (const y of YAKKAN) for (const a of parseYakkan(fs.readFileSync(R(`yakkan/${y.file}.txt`), 'utf8'))) items.push(joItem(y.id, `${y.meisho}（${y.yuko}）`, a));
      for (const k of KISEI) {
        const body = fs.readFileSync(R(`reg/${k.file}`), 'utf8');
        const arts = k.file.endsWith('.html') ? parseEurLex(body) : k.file.endsWith('.xml') ? parseCfr(body) : parseEgovLaw(JSON.parse(body).law_full_text).filter((a) => KOKUHO_JO.test(a.jo));
        for (const a of arts) items.push(joItem(k.id, k.meisho, a));
      }
      const W = (p: string) => { const [lang, ...t] = p.split(':'); const f = R(`wiki/${lang}--${t.join(':').replace(/[\/ ]/g, '_')}.json`); if (!fs.existsSync(f)) return null; const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j.wikitext ? { title: j.resolved, wikitext: j.wikitext } : null; };
      for (const [code, d] of [...Object.entries(JP_DEEP), ['ANAHD', { ja: 'ANAホールディングス', pages: ['ja:ANAホールディングス'] }] as const]) {
        const ps = d.pages.map(W).filter(Boolean) as { title: string; wikitext: string }[];
        if (ps.length) items.push(airlineItem(code, d.ja, ps));
      }
      fs.writeFileSync(String(flags.out), items.map((x) => JSON.stringify(x)).join('\n') + '\n');
      process.stdout.write(`koku-sekai: ${items.length} items -> ${flags.out}\n`);
      return;
    }
    case 'kotoba': {
      const text = toKotoba();
      if (flags.check) {
        const cur = fs.existsSync(KOTOBA) ? fs.readFileSync(KOTOBA, 'utf8') : '';
        if (cur !== text) { process.stderr.write(`koku-sekai: ${path.relative(ROOT, KOTOBA)} is stale; run node scripts/koku-sekai.mts kotoba\n`); process.exit(1); }
        process.stdout.write('koku-sekai: kotoba up to date\n');
      } else { fs.writeFileSync(KOTOBA, text); process.stdout.write(`koku-sekai: wrote ${path.relative(ROOT, KOTOBA)}\n`); }
      return;
    }
    case 'build': {
      const built = kokuSekaiFacts();
      const snapshots: Record<string, string> = {};
      const report: Record<string, unknown> = {};
      for (const [name, facts] of Object.entries(built.shards)) {
        const dangling = danglingLinks(facts);
        if (dangling.length) throw new Error(`koku-sekai: ${name}: ${dangling.length} dangling links, e.g. ${JSON.stringify(dangling.slice(0, 3))}`);
        const snap = buildSnapshot(facts, `${SNAPSHOT_ID}.${name}`);
        store.putCar(snap.basisCid, snap.carBytes);
        snapshots[name] = snap.basisCid;
        report[name] = { basisCid: snap.basisCid, carBytes: snap.carBytes.length, objects: facts.length, stats: snap.stats };
      }
      const cov = coverage(built.facts);
      const cid = store.putManifest({ schema: MANIFEST_SCHEMA, at: new Date().toISOString(), prev: store.head(), snapshots, counts: cov.counts, links: cov.links, sources: cov.sources, published: null });
      process.stdout.write(JSON.stringify({ manifestCid: cid, objectTypes: OBJECT_TYPES.length, airlines: built.counts, total: cov, snapshots: report }, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2) + '\n');
      return;
    }
    case 'sql': {
      if (!pos.length) throw new Error('usage: koku-sekai sql "<SQL>" [--snapshot NAME] [--live] [--cid CID]');
      const cid = (flags.cid as string) || snapshotCid(store, (flags.snapshot as string) || 'jp');
      const snap = flags.live ? null : store.load(cid);
      for (const q of pos) {
        const res: any = flags.live ? await sqlLive(cid, q) : sqlLocal(snap!, q);
        const rows = rowsOf(res);
        if (flags.json) process.stdout.write(JSON.stringify({ query: q, basisCid: cid, live: !!flags.live, rowCount: rows.length, rows }, null, 2) + '\n');
        else { process.stdout.write(`> ${q}\n`); printTable(rows); process.stdout.write(`(${rows.length} rows; ${flags.live ? `live ${LIVE_URL}` : 'local'}; basis ${cid})\n\n`); }
      }
      return;
    }
    case 'publish': {
      const head = store.head();
      if (!head) throw new Error('koku-sekai: no snapshot yet (run build)');
      const m = store.getManifest(head);
      const receipts: Record<string, unknown> = {}, receiptCids: Record<string, string | null> = {};
      for (const [name, basis] of Object.entries(m.snapshots)) {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', store.carPath(basis)], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`koku-sekai: car-put ${name} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
        const receipt = JSON.parse(r.stdout);
        receipts[name] = { basisCid: basis, roots: receipt.roots, blocks: receipt.blocks, verified: receipt.verified, receiptCid: receipt.receiptCid ?? null };
        receiptCids[name] = receipt.receiptCid ?? null;
        process.stderr.write(`published ${name} ${basis}\n`);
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
          const rows = rowsOf(await sqlLive(cid, ex.sql));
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
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 11).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { process.stderr.write(`koku-sekai: ${e?.message ?? e}\n`); process.exit(1); });
