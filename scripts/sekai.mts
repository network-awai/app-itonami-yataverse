#!/usr/bin/env node
// World ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world).
//
//   node scripts/sekai.mts extract --apex DIR       canonical jyuyo-infra.kotoba (pinned commit) -> ontology/sekai/jyuyo-infra-instances.json
//   node scripts/sekai.mts build                    B2 shards (GET /ipfs/<cid>, verified) -> verified snapshots in the local store (HEAD)
//   node scripts/sekai.mts sql "<SQL>" [--snapshot kokka] [--live] [--cid CID] [--json]
//   node scripts/sekai.mts publish                  car-put every HEAD snapshot to https://yataverse.com (B2)
//   node scripts/sekai.mts readback [--live]        count + checksum of every table against the B2 shard rows, and the example queries
//                                                   -> ontology/sekai/readback-receipt.json
//   node scripts/sekai.mts kotoba [--check]         write / check ontology/sekai/sekai.kotoba
//   node scripts/sekai.mts check                    offline drift: kotoba, extraction sha256, receipt consistency
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIVE_URL, MANIFEST_SCHEMA, OBJECT_TYPES, READBACK_SCHEMA, SNAPSHOT_TYPES, SekaiStore, buildSnapshot, fact, junbiSaishin, kotobaInstances,
  pack, readSources, SERIES_GEN, sekaiSqlLive, sekaiSqlLocal, sourceSeriesTuples, sqlRows, toKotoba, tupleChecksum, typeOf, unpivotSeries, worldFacts,
  type Extracted, type Fact, type SourceRows, type SourcesFile,
} from '../src/sekai.mts';

process.removeAllListeners('warning');
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
export const DATA_DIR = path.join(ROOT, 'ontology/sekai');
const SOURCES = path.join(DATA_DIR, 'sources.json');
const EXTRACTED = path.join(DATA_DIR, 'jyuyo-infra-instances.json');
const KOTOBA = path.join(DATA_DIR, 'sekai.kotoba');
const RECEIPT = path.join(DATA_DIR, 'readback-receipt.json');
/** Facts per time-series snapshot: keeps every snapshot under maxQuads 50,000 and the SQL scan cap 20,000. */
export const SERIES_MAX_FACTS = { getsuji: 2_700, nenji: 2_400 };

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha256 = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); if (['json', 'live', 'check'].includes(k)) flags[k] = true; else flags[k] = argv[++i] ?? ''; }
    else pos.push(a);
  }
  return { pos, flags };
}

/** Documented example queries (docs/sekai-ontology-sql.md); `readback` runs them and records the row counts. */
export const EXAMPLES: { name: string; snapshot: string; sql: string; setsumei: string }[] = [
  {
    name: 'sanctioned-states-foreign-minister-reserves', snapshot: 'kokka',
    setsumei: 'States that are the target of a SeisaiKankei, with the foreign minister from the UN Protocol list and the latest published total reserves (NULL plus riyu when unpublished).',
    sql: `SELECT k.kokkaId, k.namaeEn, COUNT(DISTINCT s.kankeiId) AS seisaiSu, w.namae AS gaimuDaijin, w.riyu AS gaimuRiyu, j.getsujiJiten, j.getsujiTrgmv, j.nenjiJiten, j.nenjiTrgmv, j.wbJiten, j.wbTotal, j.riyu AS junbiRiyu, c.screenDistribution
FROM SeisaiKankei s JOIN Kokka k ON k.kokkaId = s.taisho
LEFT JOIN KoshokuWaku w ON w.kokkaId = k.kokkaId AND w.koshoku = 'foreign-minister'
LEFT JOIN JunbiSaishin j ON j.kokkaId = k.kokkaId
JOIN KokkaScreen c ON c.kokkaId = k.kokkaId
WHERE s.taishoShubetsu = 'state'
GROUP BY k.kokkaId, k.namaeEn, w.namae, w.riyu, j.getsujiJiten, j.getsujiTrgmv, j.nenjiJiten, j.nenjiTrgmv, j.wbJiten, j.wbTotal, j.riyu, c.screenDistribution
ORDER BY seisaiSu DESC, k.kokkaId`,
  },
  {
    name: 'office-holders-not-observed', snapshot: 'kokka',
    setsumei: 'Offices of the 195 states that no official list on B2 names: holder NULL with the reason.',
    sql: `SELECT w.kokkaId, k.namaeEn, w.koshoku, w.genten, w.riyu FROM KoshokuWaku w JOIN Kokka k ON k.kokkaId = w.kokkaId WHERE w.namae IS NULL ORDER BY w.koshoku, w.kokkaId`,
  },
  {
    name: 'office-holders-not-observed-by-office', snapshot: 'kokka',
    setsumei: 'Count of unnamed offices per office and source.',
    sql: `SELECT koshoku, genten, COUNT(*) AS n, SUM(CASE WHEN namae IS NULL THEN 1 ELSE 0 END) AS miKansoku FROM KoshokuWaku GROUP BY koshoku, genten ORDER BY koshoku`,
  },
  {
    name: 'reserves-unknown-not-zero', snapshot: 'kokka',
    setsumei: 'Holders with no published total reserves: NULL with the reason, never 0.',
    sql: `SELECT holder, kokkaId, chiikiShutaiId, getsujiTrgmv, nenjiTrgmv, wbTotal, riyu FROM JunbiSaishin WHERE riyu IS NOT NULL ORDER BY holder`,
  },
  {
    name: 'mid-rates-for-sanctioned-states', snapshot: 'kokka',
    setsumei: 'Currencies of sanctioned states and their USD mid-rate: NULL with hantei when too few independent groups publish one.',
    sql: `SELECT DISTINCT t.kokkaId, t.tsukaCode, r.rate, r.dokuritsuSu, r.hantei, r.riyu FROM SeisaiKankei s JOIN KokkaTsuka t ON t.kokkaId = s.taisho LEFT JOIN ChukanRate r ON r.sakiTsuka = t.tsukaCode ORDER BY t.kokkaId, t.tsukaCode`,
  },
  {
    name: 'screen-distribution-default-deny', snapshot: 'kokka',
    setsumei: 'screenDistribution per state: every state is deny-by-default until an owner clearance exists; no revenue path.',
    sql: `SELECT screenDistribution, screenCollection, directRevenue, COUNT(*) AS n, SUM(CASE WHEN seisaiTaishoSu > 0 THEN 1 ELSE 0 END) AS seisaiTaisho FROM KokkaScreen GROUP BY screenDistribution, screenCollection, directRevenue`,
  },
  {
    name: 'reserves-time-series-JP', snapshot: 'shard:getsuji:JP',
    setsumei: 'Monthly total reserves of one state; the SekaiShard row in kokka names the snapshot.',
    sql: `SELECT kokkaId, jiten, kijunBi, trgmv, rxf11fx, ketsuraku FROM JunbiGetsuji WHERE kokkaId = 'JP' ORDER BY jiten`,
  },
  {
    name: 'reserves-annual-KP', snapshot: 'shard:nenji:KP',
    setsumei: 'A sanctioned state the IMF does not publish: no rows in the series snapshots, and JunbiSaishin carries the reason.',
    sql: `SELECT kokkaId, jiten, trgmv, wbTotal, ketsuraku FROM JunbiNenji WHERE kokkaId = 'KP' ORDER BY jiten`,
  },
  {
    name: 'reserves-annual-RU', snapshot: 'shard:nenji:RU',
    setsumei: 'Annual IMF and World Bank total reserves of a sanctioned state side by side.',
    sql: `SELECT kokkaId, jiten, trgmv, wbTotal, ketsuraku FROM JunbiNenji WHERE kokkaId = 'RU' ORDER BY jiten`,
  },
  {
    name: 'sanctions-probe-outcomes', snapshot: 'kokka',
    setsumei: 'Every SeisaiKankei with the B2 probe outcome of its official source.',
    sql: `SELECT kakuninOutcome, kitei, COUNT(*) AS n FROM SeisaiKankei GROUP BY kakuninOutcome, kitei ORDER BY kakuninOutcome, kitei`,
  },
];

async function loadSources(): Promise<{ pins: SourcesFile; src: SourceRows; ext: Extracted }> {
  const pins = readJson(SOURCES) as SourcesFile;
  const src = await readSources(pins.manifests, { url: pins.target });
  const extFile = readJson(EXTRACTED);
  return { pins, src, ext: { SeisaiKankei: extFile.SeisaiKankei, KokkaCiRegistry: extFile.KokkaCiRegistry } };
}

export interface BuildResult { snapshots: Record<string, { basisCid: string; facts: number; quads: number; carBytes: number; types: Record<string, number> }>; facts: Record<string, Fact[]>; src: SourceRows; sourceRowCounts: Record<string, number> }

export async function buildAll(store: SekaiStore): Promise<BuildResult> {
  const { pins, src, ext } = await loadSources();
  const world = worldFacts(src, ext, pins.listDates);
  const facts: Record<string, Fact[]> = { ...world.bySnapshot };
  const getsuji = pack(world.seriesHolders.getsuji, 'junbi-getsuji', SERIES_MAX_FACTS.getsuji);
  const nenji = pack(world.seriesHolders.nenji, 'junbi-nenji', SERIES_MAX_FACTS.nenji);
  Object.assign(facts, getsuji, nenji);
  const out: BuildResult['snapshots'] = {};
  const put = (name: string) => {
    const snap = buildSnapshot(facts[name], `sekai.${name}`);
    store.putCar(snap.basisCid, snap.carBytes);
    const types: Record<string, number> = {};
    for (const f of facts[name]) types[typeOf(f)] = (types[typeOf(f)] ?? 0) + 1;
    out[name] = { basisCid: snap.basisCid, facts: facts[name].length, quads: Number(snap.stats?.quads ?? 0), carBytes: snap.carBytes.length, types };
    process.stderr.write(`built ${name} ${facts[name].length} facts ${snap.stats?.quads} quads ${snap.carBytes.length} bytes\n`);
  };
  for (const name of [...Object.keys(getsuji), ...Object.keys(nenji), 'koshoku', 'kansoku', 'cofer']) put(name);
  // The kokka hub last: it carries the per-holder index into the series snapshots.
  const shardOf = { getsuji: new Map<string, string>(), nenji: new Map<string, string>() };
  const index: Fact[] = [];
  for (const [kind, group] of [['getsuji', getsuji], ['nenji', nenji]] as const) for (const [name, rows] of Object.entries(group)) {
    const byHolder = new Map<string, Fact[]>();
    for (const f of rows) (byHolder.get(f.holder as string) ?? byHolder.set(f.holder as string, []).get(f.holder as string)!).push(f);
    for (const [h, hr] of byHolder) {
      shardOf[kind].set(h, name);
      index.push(fact('SekaiShard', `${kind}:${h}`, { shardId: `${kind}:${h}`, holder: h, kokkaId: (hr[0].kokkaId as string) ?? null, kind, snapshot: name, basisCid: out[name].basisCid, rows: hr.length, genCid: [...new Set(hr.flatMap((f) => SERIES_GEN.get(f) ?? []))].sort().join(','), jotai: 'derived' }));
    }
  }
  const basis = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.basisCid]));
  const kokkaRows = facts.kokka.filter((f) => typeOf(f) === 'Kokka');
  const saishin = junbiSaishin(world, shardOf, basis, kokkaRows);
  const views = EXAMPLES.map((e) => fact('SqlView', e.name, { name: e.name, snapshot: e.snapshot, sql: e.sql, setsumei: e.setsumei, genCid: null, jotai: 'derived' }));
  facts.kokka = [...facts.kokka, ...saishin, ...index, ...views];
  put('kokka');
  return { snapshots: out, facts, src, sourceRowCounts: world.sourceRowCounts };
}

function snapshotCid(store: SekaiStore, name: string): string {
  const head = store.head();
  if (!head) throw new Error('sekai: no snapshot yet (run build)');
  const m = store.getManifest(head);
  const cid = m.snapshots[name];
  if (!cid) throw new Error(`sekai: no snapshot ${name}`);
  return cid;
}

/** `shard:<kind>:<ISO2>` resolves through the SekaiShard index of the kokka snapshot. */
function resolveSnapshot(store: SekaiStore, name: string): string {
  if (!name.startsWith('shard:')) return snapshotCid(store, name);
  const [, kind, k] = name.split(':');
  const snap = store.load(snapshotCid(store, 'kokka'));
  const rows = sqlRows(sekaiSqlLocal(snap, `SELECT basisCid FROM SekaiShard WHERE kind = '${kind}' AND kokkaId = '${k}'`));
  // A state with no series has no shard: run the query on the first series snapshot, where it returns 0 rows.
  if (!rows.length) return snapshotCid(store, `junbi-${kind}-00`);
  return String(rows[0].basisCid);
}

function printTable(rows: Record<string, unknown>[]) {
  if (!rows.length) { process.stdout.write('(no rows)\n'); return; }
  const cols = Object.keys(rows[0]);
  process.stdout.write(cols.join('\t') + '\n');
  for (const r of rows.slice(0, 200)) process.stdout.write(cols.map((c) => String(r[c] ?? 'NULL')).join('\t') + '\n');
}

/** Which source tuples a table must reproduce, and which columns to read back. */
const PLAIN_TABLES: Record<string, { snapshot: string; source: string[]; cols: string[]; tuple: (r: Record<string, any>) => unknown[] }> = {
  Kokka: { snapshot: 'kokka', source: ['jyuyo-infra:kokka'], cols: ['kokkaId', 'iso3', 'm49', 'namaeEn', 'unChii', 'chiikiM49'], tuple: (r) => [r.kokkaId, r.iso3, r.m49, r.namaeEn, r.unChii, r.chiikiM49 ?? null] },
  KokkaTsuka: { snapshot: 'kokka', source: ['gaika-junbi:kokka'], cols: ['kokkaId', 'tsukaCode'], tuple: () => [] },
  ChukanRate: { snapshot: 'kokka', source: ['tsuka-kawase:chukan'], cols: ['motoTsuka', 'sakiTsuka', 'hantei', 'dokuritsuSu', 'keisanAt'], tuple: (r) => [r.motoTsuka, r.sakiTsuka, r.hantei, r.dokuritsuSu, r.keisanAt] },
  RateKansoku: { snapshot: 'kansoku', source: ['tsuka-kawase:kansoku'], cols: ['kansokuId', 'rateGenId', 'motoTsuka', 'sakiTsuka', 'rate', 'kansokuAt'], tuple: (r) => [r.kansokuId, r.rateGenId, r.motoTsuka, r.sakiTsuka, r.rate, r.kansokuAt] },
  KoshokuKiroku: { snapshot: 'koshoku', source: ['koshoku:un-protocol', 'koshoku:cia-world-leaders', 'koshoku:wbg-governors'], cols: ['kokkaId', 'namae', 'shokumei'], tuple: (r) => [r.kokkaId, r.namae, r.shokumei] },
  KoshokuShogo: { snapshot: 'koshoku', source: ['koshoku:curated-match'], cols: ['shogoKey', 'sourceUrl', 'matched'], tuple: (r) => [r.key, r.source, !!r.matched] },
  KoshokuPeji: { snapshot: 'koshoku', source: ['koshoku:office-pages'], cols: ['sourceUrl', 'status', 'sha256'], tuple: (r) => [r.source, r.status, r.sha256 ?? null] },
  ShushuProbe: { snapshot: 'kansoku', source: ['gaika-junbi:probes', 'koshoku:probes', 'jyuyo-infra:probes', 'koshoku:cia-pages'], cols: ['refId', 'url', 'outcome'], tuple: (r) => (r.slug ? [r.slug, null, r.status] : [r.id, r.url ?? r.source, r.outcome]) },
  Moura: { snapshot: 'kansoku', source: ['jyuyo-infra:moura'], cols: ['sokuteiId', 'bunshi', 'bunbo', 'michi'], tuple: (r) => [r.sokuteiId, r.bunshi, r.bunbo, r.michi] },
  CoferKosei: { snapshot: 'cofer', source: ['gaika-junbi:cofer'], cols: ['gun', 'transformation', 'currency', 'jiten', 'value'], tuple: (r) => [r.gun, r.transformation, r.currency, r.jiten, String(r.value)] },
};

async function readback(store: SekaiStore, live: boolean) {
  const head = store.head();
  if (!head) throw new Error('sekai: no snapshot yet (run build)');
  const m = store.getManifest(head);
  const { src, ext } = await loadSources();
  const run = async (cid: string, q: string) => sqlRows(live ? await sekaiSqlLive(cid, q) : sekaiSqlLocal(store.load(cid), q));
  const tables: Record<string, unknown>[] = [];
  const record = (table: string, snapshots: string[], source: { count: number; sha256: string }, read: { count: number; sha256: string }) => {
    const ok = source.count === read.count && source.sha256 === read.sha256;
    tables.push({ table, snapshots, sourceCount: source.count, sqlCount: read.count, sourceSha256: source.sha256, sqlSha256: read.sha256, match: ok });
    process.stdout.write(`${ok ? 'ok  ' : 'DIFF'} ${table.padEnd(16)} ${String(read.count).padStart(7)} / ${String(source.count).padStart(7)}\n`);
  };
  for (const [table, t] of Object.entries(PLAIN_TABLES)) {
    if (table === 'KokkaTsuka') {
      const srcT = src.roles['gaika-junbi:kokka'].flatMap((sh) => sh.rows.flatMap((r) => (r.tsukaCodes as string[]).map((c) => [r.kokkaId, c])));
      record(table, [t.snapshot], tupleChecksum(srcT), tupleChecksum((await run(m.snapshots[t.snapshot], `SELECT kokkaId, tsukaCode FROM KokkaTsuka`)).map((r) => [r.kokkaId, r.tsukaCode])));
      continue;
    }
    // fact() stores an empty source string as NULL (unknown), so the source side is normalised the same way.
    const srcT = t.source.flatMap((k) => (src.roles[k] ?? []).flatMap((sh) => sh.rows.map((r) => t.tuple(r).map((v) => (v === '' ? null : v)))));
    const rows = await run(m.snapshots[t.snapshot], `SELECT ${t.cols.join(', ')} FROM ${table}`);
    const sqlT = rows.map((r) => t.cols.map((c) => r[c] ?? null));
    record(table, [t.snapshot], tupleChecksum(srcT), tupleChecksum(sqlT));
  }
  // Canonical kotoba rows: compare against the extraction.
  for (const [table, key, idCol] of [['SeisaiKankei', 'SeisaiKankei', 'kankei-id'], ['KokkaCiRegistry', 'KokkaCiRegistry', 'registry-id']] as const) {
    const snap = table === 'SeisaiKankei' ? 'kokka' : 'kansoku';
    const idSql = table === 'SeisaiKankei' ? 'kankeiId' : 'registryId';
    const second = table === 'SeisaiKankei' ? ['taisho', 'taisho'] : ['kokkaId', 'kokka-id'];
    const rows = await run(m.snapshots[snap], `SELECT ${idSql}, ${second[0]} FROM ${table}`);
    record(table, [snap], tupleChecksum((ext as any)[key].map((r: any) => [r[idCol], r[second[1]]])), tupleChecksum(rows.map((r) => [r[idSql], r[second[0]]])));
  }
  // Time series: unpivot every series snapshot back to (holder, series, jiten, value).
  for (const [table, prefix, keys] of [['JunbiGetsuji', 'junbi-getsuji-', ['gaika-junbi:il-monthly']], ['JunbiNenji', 'junbi-nenji-', ['gaika-junbi:il-annual', 'gaika-junbi:wb-annual']]] as const) {
    const names = Object.keys(m.snapshots).filter((n) => n.startsWith(prefix)).sort();
    const all: Record<string, unknown>[] = [];
    for (const n of names) all.push(...await run(m.snapshots[n], `SELECT * FROM ${table}`));
    record(`${table} (cells)`, names, tupleChecksum(sourceSeriesTuples(src, [...keys])), tupleChecksum(unpivotSeries(all)));
  }
  // The documented examples.
  const examples: Record<string, unknown>[] = [];
  for (const ex of EXAMPLES) {
    const cid = resolveSnapshot(store, ex.snapshot);
    const t = Date.now();
    try {
      const rows = await run(cid, ex.sql);
      examples.push({ name: ex.name, snapshot: ex.snapshot, basisCid: cid, rowCount: rows.length, ms: Date.now() - t, sample: rows.slice(0, 8) });
      process.stdout.write(`ok   ${String(rows.length).padStart(5)} rows  ${ex.name}\n`);
    } catch (e: any) {
      examples.push({ name: ex.name, snapshot: ex.snapshot, basisCid: cid, error: String(e?.message ?? e) });
      process.stdout.write(`FAIL ${ex.name}: ${e?.message ?? e}\n`);
    }
  }
  return { schema: READBACK_SCHEMA, at: new Date().toISOString(), live, url: live ? `${LIVE_URL}/ontology/sql` : null, manifestCid: head, snapshots: m.snapshots, tables, examples, allMatch: tables.every((t) => t.match), guards: { storageBackend: 'backblaze-b2', r2Used: false, piiBeyondPublicOfficeRecords: false, outreach: false, directRevenue: false, screenDistribution: 'deny-by-default' } };
}

export function extractKotoba(apexDir: string, commit: string) {
  const rel = 'ontology/domains/jyuyo-infra.kotoba';
  const r = spawnSync('git', ['-C', apexDir, 'show', `${commit}:${rel}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`sekai: git show ${commit}:${rel} failed: ${r.stderr}`);
  const inst = kotobaInstances(r.stdout, ['SeisaiKankei', 'KokkaCiRegistry']);
  return {
    schema: 'yataverse.sekai.kotoba-extract/v1', source: { repo: 'network-awai/network-awai-apex', commit, path: rel, sha256: sha256(r.stdout) },
    SeisaiKankei: inst.filter((x) => x.cls === 'SeisaiKankei').map((x) => x.props),
    KokkaCiRegistry: inst.filter((x) => x.cls === 'KokkaCiRegistry').map((x) => x.props),
  };
}

export function check(): string[] {
  const errs: string[] = [];
  if (!fs.existsSync(KOTOBA) || fs.readFileSync(KOTOBA, 'utf8') !== toKotoba()) errs.push('ontology/sekai/sekai.kotoba drifted from src/sekai.mts (run: node scripts/sekai.mts kotoba)');
  const pins = readJson(SOURCES) as SourcesFile;
  const ext = readJson(EXTRACTED);
  if (ext.source.commit !== pins.apexCommit || ext.source.sha256 !== pins.kotoba.sha256) errs.push('jyuyo-infra-instances.json does not match the pinned apex commit / sha256 in sources.json');
  for (const k of ['SeisaiKankei', 'KokkaCiRegistry'] as const) if (ext[k].length !== pins.kotoba.extracted[k]) errs.push(`${k}: ${ext[k].length} extracted rows, sources.json pins ${pins.kotoba.extracted[k]}`);
  if (fs.existsSync(RECEIPT)) {
    const rc = readJson(RECEIPT);
    if (rc.schema !== READBACK_SCHEMA) errs.push('readback receipt schema');
    if (!rc.allMatch) errs.push('readback receipt records a count / checksum mismatch');
    if (!rc.live) errs.push('readback receipt is not a live readback');
    if (rc.examples.some((e: any) => e.error)) errs.push('readback receipt records a failing example query');
    const known = new Set(OBJECT_TYPES.map((o) => o.id));
    for (const t of rc.tables) if (!known.has(String(t.table).split(' ')[0])) errs.push(`receipt table ${t.table} is not an ObjectType`);
    for (const name of Object.keys(rc.snapshots)) if (!Object.keys(SNAPSHOT_TYPES).some((p) => name === p || name.startsWith(`${p}-`))) errs.push(`receipt snapshot ${name} is unknown`);
    if (rc.guards?.r2Used !== false || rc.guards?.storageBackend !== 'backblaze-b2') errs.push('receipt guards: storage must be B2, never R2');
  }
  return errs;
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos.shift();
  const store = new SekaiStore();
  switch (cmd) {
    case 'extract': {
      const pins = readJson(SOURCES) as SourcesFile;
      const out = extractKotoba(String(flags.apex), pins.apexCommit);
      fs.writeFileSync(EXTRACTED, JSON.stringify(out, null, 1) + '\n');
      process.stdout.write(JSON.stringify({ sha256: out.source.sha256, SeisaiKankei: out.SeisaiKankei.length, KokkaCiRegistry: out.KokkaCiRegistry.length }) + '\n');
      return;
    }
    case 'kotoba': {
      if (flags.check) { if (fs.readFileSync(KOTOBA, 'utf8') !== toKotoba()) { process.stderr.write('sekai: sekai.kotoba drifted\n'); process.exit(1); } return; }
      fs.writeFileSync(KOTOBA, toKotoba());
      return;
    }
    case 'check': {
      const errs = check();
      for (const e of errs) process.stderr.write(`sekai: ${e}\n`);
      if (errs.length) process.exit(1);
      process.stdout.write('sekai: no drift\n');
      return;
    }
    case 'build': {
      const res = await buildAll(store);
      const counts: Record<string, number> = {};
      for (const s of Object.values(res.snapshots)) for (const [t, n] of Object.entries(s.types)) if (t !== 'Kokka' || !counts.Kokka) counts[t] = (counts[t] ?? 0) + n;
      const cid = store.putManifest({ schema: MANIFEST_SCHEMA, at: new Date().toISOString(), prev: store.head(), sources: sha256(fs.readFileSync(SOURCES)), snapshots: Object.fromEntries(Object.entries(res.snapshots).map(([k, v]) => [k, v.basisCid])), counts, published: null });
      process.stdout.write(JSON.stringify({ manifestCid: cid, sourceRowCounts: res.sourceRowCounts, counts, snapshots: Object.fromEntries(Object.entries(res.snapshots).map(([k, v]) => [k, { basisCid: v.basisCid, facts: v.facts, quads: v.quads, carBytes: v.carBytes }])) }, null, 2) + '\n');
      return;
    }
    case 'sql': {
      if (!pos.length) throw new Error('usage: sekai sql "<SQL>" [--snapshot kokka|koshoku|kansoku|cofer|junbi-getsuji-NN|junbi-nenji-NN|shard:getsuji:JP] [--live] [--cid CID]');
      const cid = (flags.cid as string) || resolveSnapshot(store, (flags.snapshot as string) || 'kokka');
      for (const q of pos) {
        const rows = sqlRows(flags.live ? await sekaiSqlLive(cid, q) : sekaiSqlLocal(store.load(cid), q));
        if (flags.json) process.stdout.write(JSON.stringify({ query: q, basisCid: cid, live: !!flags.live, rowCount: rows.length, rows }, null, 2) + '\n');
        else { process.stdout.write(`> ${q}\n`); printTable(rows); process.stdout.write(`(${rows.length} rows; ${flags.live ? `live ${LIVE_URL}` : 'local'}; basis ${cid})\n\n`); }
      }
      return;
    }
    case 'publish': {
      const head = store.head();
      if (!head) throw new Error('sekai: no snapshot yet (run build)');
      const m = store.getManifest(head);
      const receipts: Record<string, unknown> = {};
      for (const [name, cid] of Object.entries(m.snapshots)) {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', store.carPath(cid)], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`sekai: car-put ${name} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
        const receipt = JSON.parse(r.stdout);
        receipts[name] = { basisCid: cid, blocks: receipt.blocks?.length ?? receipt.blocks, verified: receipt.verified };
        process.stdout.write(`put  ${name} ${cid}\n`);
      }
      const at = new Date().toISOString();
      const cid = store.putManifest({ ...m, at, prev: head, published: { url: LIVE_URL, at } });
      process.stdout.write(JSON.stringify({ manifestCid: cid, snapshots: receipts }, null, 2) + '\n');
      return;
    }
    case 'readback': {
      const rc = await readback(store, !!flags.live);
      if (flags.live) fs.writeFileSync(RECEIPT, JSON.stringify(rc, null, 2) + '\n');
      else process.stdout.write(JSON.stringify({ allMatch: rc.allMatch }) + '\n');
      if (!rc.allMatch || rc.examples.some((e: any) => e.error)) process.exitCode = 1;
      return;
    }
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((x) => x.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { process.stderr.write(`sekai: ${e?.stack ?? e}\n`); process.exit(1); });
