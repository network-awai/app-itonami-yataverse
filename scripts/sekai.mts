#!/usr/bin/env node
// World ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world).
//
//   node scripts/sekai.mts import --apex DIR        one-time import: jyuyo-infra.kotoba (pinned commit) SeisaiKankei / KokkaCiRegistry
//                                                   -> own NDJSON shards on B2 -> ontology/sekai/kotoba-shards.json (pointer)
//   node scripts/sekai.mts hokan                    guarded live probes of the public official sources that would close a gap
//                                                   -> NDJSON shard on B2 -> ontology/sekai/hokan.json (pointer)
//   node scripts/sekai.mts build                    B2 shards (GET /ipfs/<cid>, verified) -> verified snapshots in the local store (HEAD)
//   node scripts/sekai.mts sql "<SQL>" [--snapshot kokka] [--live] [--cid CID] [--json]
//   node scripts/sekai.mts publish                  car-put every HEAD snapshot to https://yataverse.com (B2)
//   node scripts/sekai.mts readback [--live]        count + checksum of every table against the B2 shard rows, and the example queries
//                                                   -> ontology/sekai/readback-receipt.json
//   node scripts/sekai.mts canon                    append the epoch (DAG-CBOR on B2, prev = the last head) after a live readback
//                                                   -> ontology/sekai/canonical.json (pointer) and gap-register.json (export)
//   node scripts/sekai.mts pin --apex DIR           pin the newest collector runs from DIR/ontology/evidence/*-receipt.json -> sources.json
//   node scripts/sekai.mts sync --apex DIR          pin, build, publish, readback --live and canon in one go (the collectors chain into this)
//   node scripts/sekai.mts kotoba [--check]         write / check ontology/sekai/sekai.kotoba
//   node scripts/sekai.mts check [--live]           drift: pointers vs the SQL readback; --live also reads every epoch back from B2
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DATASETS, LIVE_URL, MANIFEST_SCHEMA, OBJECT_TYPES, READBACK_SCHEMA, SNAPSHOT_TYPES, SekaiStore, buildSnapshot, fact, junbiSaishin, kotobaInstances,
  pack, readSources, SERIES_GEN, sekaiSqlLive, sekaiSqlLocal, sourceSeriesTuples, sqlRows, toKotoba, tupleChecksum, typeOf, unpivotSeries, worldFacts,
  type Extracted, type Fact, type SourceRows, type SourcesFile,
} from '../src/sekai.mts';
import {
  CANONICAL_SCHEMA, EPOCH_SCHEMA, GAP_REGISTER_SCHEMA, HOKAN_SCHEMA, KOTOBA_SHARDS_SCHEMA, TRAVEL_CLASSES, canonicalPointer, decodeEpoch, encodeEpoch,
  mouraKesson, packBySize, readShard, readTravel, shardPointer, travelFact, travelMoura, travelTuple,
  type Canonical, type Epoch, type HokanRow, type KotobaShards, type ShardPointer, type TravelRun,
} from '../src/sekai-canon.mts';
import { HOKAN_TARGETS, cbuCurrencies, guardedFetch, nbuCurrencies } from '../src/sekai-hokan.mts';
import { mustVerify } from '../src/sekai.mts';
import { parseCar } from '../src/car.mts';

process.removeAllListeners('warning');
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
export const DATA_DIR = path.join(ROOT, 'ontology/sekai');
const SOURCES = path.join(DATA_DIR, 'sources.json');
const EXTRACTED = path.join(DATA_DIR, 'jyuyo-infra-instances.json');
const KOTOBA_SHARDS = path.join(DATA_DIR, 'kotoba-shards.json');
const HOKAN = path.join(DATA_DIR, 'hokan.json');
const CANONICAL = path.join(DATA_DIR, 'canonical.json');
const GAP_REGISTER = path.join(DATA_DIR, 'gap-register.json');
const KOTOBA = path.join(DATA_DIR, 'sekai.kotoba');
const RECEIPT = path.join(DATA_DIR, 'readback-receipt.json');
/** Facts per time-series snapshot: keeps every snapshot under maxQuads 50,000 and the SQL scan cap 20,000. */
export const SERIES_MAX_FACTS = { getsuji: 2_700, nenji: 2_400 };
/** Travel snapshots: under 10,000 facts and the 8 MiB CAR cap (about 230 bytes per quad). */
export const TRAVEL_LIMITS = { maxFacts: 9_000, maxQuads: 30_000 };

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha256 = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');
const fileSha = (p: string) => (fs.existsSync(p) ? sha256(fs.readFileSync(p)) : null);

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); if (['json', 'live', 'check', 'reverse'].includes(k)) flags[k] = true; else flags[k] = argv[++i] ?? ''; }
    else pos.push(a);
  }
  return { pos, flags };
}

/** Documented queries. `hub` names the snapshot that stores the SqlView row (kokka keeps the original ten). */
export const EXAMPLES: { name: string; snapshot: string; sql: string; setsumei: string; hub?: 'kokka' | 'moura' }[] = [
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
    setsumei: 'Offices of the 195 states that no official source on B2 names: holder NULL with the reason.',
    sql: `SELECT w.kokkaId, k.namaeEn, w.koshoku, w.genten, w.riyu FROM KoshokuWaku w JOIN Kokka k ON k.kokkaId = w.kokkaId WHERE w.jotai = 'not-observed' ORDER BY w.koshoku, w.kokkaId`,
  },
  {
    name: 'office-holders-not-observed-by-office', snapshot: 'kokka',
    setsumei: 'Count of unnamed offices per office; structural rows (held by another office, no holder printed) are not gaps.',
    sql: `SELECT koshoku, COUNT(*) AS n, SUM(CASE WHEN jotai = 'not-observed' THEN 1 ELSE 0 END) AS miKansoku, SUM(CASE WHEN jotai = 'structural' THEN 1 ELSE 0 END) AS kozo FROM KoshokuWaku GROUP BY koshoku ORDER BY koshoku`,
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
  // Coverage and gap views (stored in moura). Each dataset has a view over its own snapshot; readback checks that
  // the view and the materialised DatasetMoura row agree.
  { hub: 'moura', name: 'coverage-all', snapshot: 'moura', setsumei: 'Observed / expected per dataset, table and axis; michi = unknown (never counted as 0), gaito = not applicable.',
    sql: `SELECT dataset, hyo, jiku, kansoku, kitai, michi, gaito, kijunBi, keikaNissu, genten FROM DatasetMoura ORDER BY dataset, hyo, jiku` },
  { hub: 'moura', name: 'gap-register-by-code', snapshot: 'moura', setsumei: 'The gap register grouped by dataset, table and reason code.',
    sql: `SELECT dataset, hyo, kessonCode, jotai, COUNT(*) AS n FROM Kesson GROUP BY dataset, hyo, kessonCode, jotai ORDER BY dataset, hyo, kessonCode` },
  { hub: 'moura', name: 'gap-closure-attempts', snapshot: 'moura', setsumei: 'Every guarded probe of a public official source made to close a gap, with robots.txt and the outcome.',
    sql: `SELECT mokuteki, kagi, host, robots, status, outcome FROM HokanProbe ORDER BY mokuteki, kagi, host` },
  { hub: 'moura', name: 'fx-gaps-closable-by-new-sources', snapshot: 'moura', setsumei: 'USD pairs short of three independent groups that the probed official rate tables also publish.',
    sql: `SELECT kagi, kessonCode, riyu, hokanKekka FROM Kesson WHERE hyo = 'ChukanRate' AND hokanKekka LIKE '%closable%' ORDER BY kagi` },
  { hub: 'moura', name: 'coverage-koshoku', snapshot: 'kokka', setsumei: 'koshoku view: offices observed / expected over KoshokuWaku.',
    sql: `SELECT koshoku AS jiku, SUM(CASE WHEN jotai = 'observed' THEN 1 ELSE 0 END) AS kansoku, COUNT(*) AS kitai, SUM(CASE WHEN jotai = 'not-observed' THEN 1 ELSE 0 END) AS michi, SUM(CASE WHEN jotai = 'structural' THEN 1 ELSE 0 END) AS gaito FROM KoshokuWaku GROUP BY koshoku ORDER BY koshoku` },
  { hub: 'moura', name: 'coverage-gaika-junbi', snapshot: 'kokka', setsumei: 'gaika-junbi view: holders with a published latest total, by reason.',
    sql: `SELECT riyu, COUNT(*) AS n FROM JunbiSaishin GROUP BY riyu ORDER BY riyu` },
  { hub: 'moura', name: 'coverage-tsuka-kawase', snapshot: 'kokka', setsumei: 'tsuka-kawase view: USD pairs by hantei and number of independent groups.',
    sql: `SELECT hantei, dokuritsuSu, COUNT(*) AS n FROM ChukanRate GROUP BY hantei, dokuritsuSu ORDER BY hantei, dokuritsuSu` },
  { hub: 'moura', name: 'coverage-ci-registry', snapshot: 'ci-registry', setsumei: 'ci-registry view: registry rows by confirmation state.',
    sql: `SELECT kakuninJotai, COUNT(*) AS n, SUM(CASE WHEN kankatsuKikan IS NULL THEN 1 ELSE 0 END) AS kikanNull FROM KokkaCiRegistry GROUP BY kakuninJotai ORDER BY kakuninJotai` },
  { hub: 'moura', name: 'coverage-seisai', snapshot: 'seisai', setsumei: 'seisai view: relations by probe outcome and stance review state (stances are reviewed by the owner only).',
    sql: `SELECT kakuninOutcome, tachibaKakunin, COUNT(*) AS n FROM SeisaiKankei GROUP BY kakuninOutcome, tachibaKakunin ORDER BY kakuninOutcome` },
  { hub: 'moura', name: 'coverage-travel', snapshot: 'travel', setsumei: 'travel view: rows per class against the world denominator the collector states.',
    sql: `SELECT kurasuId, kensu, sekaiBosu, mouraRitsu, jotai, joryuKijunJikoku FROM TravelMoura ORDER BY kurasuId` },
];

// ── Sources (everything is read from B2 by CID; the repository holds pointers only) ───────────────────

interface Loaded { pins: SourcesFile; src: SourceRows; ext: Extracted; travel: TravelRun; hokan: HokanRow[]; kotobaShards: KotobaShards; hokanPtr: ShardPointer | null }

async function loadSources(): Promise<Loaded> {
  const pins = readJson(SOURCES) as SourcesFile;
  const opts = { url: pins.target };
  const src = await readSources(pins.manifests, opts);
  if (!fs.existsSync(KOTOBA_SHARDS)) throw new Error('sekai: no ontology/sekai/kotoba-shards.json (run: node scripts/sekai.mts import --apex DIR)');
  const ks = readJson(KOTOBA_SHARDS) as KotobaShards;
  const ext: Extracted = {
    SeisaiKankei: await readShard(ks.shards.SeisaiKankei, opts), KokkaCiRegistry: await readShard(ks.shards.KokkaCiRegistry, opts),
    genCid: { SeisaiKankei: ks.shards.SeisaiKankei.cid, KokkaCiRegistry: ks.shards.KokkaCiRegistry.cid },
  };
  const travel = await readTravel(pins.travel, opts);
  const hp = fs.existsSync(HOKAN) ? readJson(HOKAN) : null;
  const hokan = hp ? (await readShard(hp.shard, opts)) as HokanRow[] : [];
  return { pins, src, ext, travel, hokan, kotobaShards: ks, hokanPtr: hp?.shard ?? null };
}

/** The as-of date of an epoch: the newest collector run it pins (deterministic: same pins, same snapshots). */
export function asOfDate(pins: SourcesFile): string {
  return [...pins.manifests.map((m) => m.runId), pins.travel.runId].sort().at(-1)!.slice(0, 10);
}

/** Independence group of a live rate source (NBP tables A and B are one group). */
const groupOf = (rateGenId: string) => rateGenId.replace(/-[ab]$/, '');

export interface BuildResult { snapshots: Record<string, { basisCid: string; facts: number; quads: number; carBytes: number; types: Record<string, number> }>; facts: Record<string, Fact[]>; loaded: Loaded }

const TRAVEL_GEN = new WeakMap<Fact, string>();

export async function buildAll(store: SekaiStore): Promise<BuildResult> {
  const loaded = await loadSources();
  const { pins, src, ext, travel, hokan } = loaded;
  const asOf = asOfDate(pins);
  const world = worldFacts(src, ext, pins.listDates);
  const facts: Record<string, Fact[]> = { ...world.bySnapshot };
  const getsuji = pack(world.seriesHolders.getsuji, 'junbi-getsuji', SERIES_MAX_FACTS.getsuji);
  const nenji = pack(world.seriesHolders.nenji, 'junbi-nenji', SERIES_MAX_FACTS.nenji);
  Object.assign(facts, getsuji, nenji);

  // travel: one group of snapshots per TRAVEL_CLASSES snapshot prefix, classes in key order.
  const travelGroups: Record<string, Fact[]> = {};
  for (const [cls, shards] of Object.entries(travel.classes)) {
    const prefix = TRAVEL_CLASSES[cls].snapshot;
    for (const sh of shards) for (const row of sh.rows) { const f = travelFact(cls, row); TRAVEL_GEN.set(f, sh.cid); (travelGroups[prefix] ??= []).push(f); }
  }
  const travelSnaps: Record<string, Fact[]> = {};
  for (const [prefix, fs_] of Object.entries(travelGroups).sort()) {
    fs_.sort((a, c) => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0));
    Object.assign(travelSnaps, packBySize(fs_, prefix, TRAVEL_LIMITS));
  }
  Object.assign(facts, travelSnaps);

  const out: BuildResult['snapshots'] = {};
  const put = (name: string) => {
    const snap = buildSnapshot(facts[name], `sekai.${name}`);
    store.putCar(snap.basisCid, snap.carBytes);
    const types: Record<string, number> = {};
    for (const f of facts[name]) types[typeOf(f)] = (types[typeOf(f)] ?? 0) + 1;
    out[name] = { basisCid: snap.basisCid, facts: facts[name].length, quads: Number(snap.stats?.quads ?? 0), carBytes: snap.carBytes.length, types };
    process.stderr.write(`built ${name} ${facts[name].length} facts ${snap.stats?.quads} quads ${snap.carBytes.length} bytes\n`);
  };
  for (const name of [...Object.keys(getsuji), ...Object.keys(nenji), ...Object.keys(travelSnaps), 'koshoku', 'kansoku', 'cofer', 'seisai', 'ci-registry']) put(name);

  // travel hub: coverage and the shard index.
  const tshard: Fact[] = [];
  for (const [name, rows] of Object.entries(travelSnaps)) for (const cls of [...new Set(rows.map(typeOf))].sort()) {
    const of = rows.filter((f) => typeOf(f) === cls);
    tshard.push(fact('TravelShard', `${name}:${cls}`, { shardId: `${name}:${cls}`, kurasuId: cls, snapshot: name, basisCid: out[name].basisCid, rows: of.length, genCids: [...new Set(of.map((f) => TRAVEL_GEN.get(f)!))].sort().join(',') }));
  }
  facts.travel = [...travelMoura(travel), ...tshard];
  put('travel');

  // The kokka hub: the per-holder index into the series snapshots, the latest reserves, the documented views.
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
  const views = (hub: 'kokka' | 'moura') => EXAMPLES.filter((e) => (e.hub ?? 'kokka') === hub).map((e) => fact('SqlView', e.name, { name: e.name, snapshot: e.snapshot, sql: e.sql, setsumei: e.setsumei, genCid: null, jotai: 'derived' }));
  facts.kokka = [...facts.kokka, ...saishin, ...index, ...views('kokka')];
  put('kokka');

  // moura: coverage, the gap register and the gap-closure probes.
  // A group can give USD->X only when one of its sources publishes both legs (its own currency counts as a leg):
  // NBP table B prints AED but not USD, so NBP gives no USD/AED. This is the tsuka-kawase rule.
  const bySource = new Map<string, Set<string>>();
  for (const r of facts.kansoku.filter((f) => typeOf(f) === 'RateKansoku')) {
    const set = bySource.get(String(r.rateGenId)) ?? bySource.set(String(r.rateGenId), new Set()).get(String(r.rateGenId))!;
    set.add(String(r.motoTsuka)); set.add(String(r.sakiTsuka));
  }
  const rateGroups = new Map<string, string[]>();
  for (const [gen, codes] of bySource) if (codes.has('USD')) for (const c of codes) {
    const g = groupOf(gen);
    if (!(rateGroups.get(c) ?? []).includes(g)) rateGroups.set(c, [...(rateGroups.get(c) ?? []), g].sort());
  }
  const { moura, kesson } = mouraKesson({ asOf, kokka: kokkaRows, facts, series: world.seriesHolders, travel, hokan, rateGroups });
  const hokanFacts = hokan.map((h) => fact('HokanProbe', h.probeId, { probeId: h.probeId, mokuteki: h.mokuteki, kagi: h.kagi, url: h.url, host: h.host, robots: h.robots, status: h.status, contentType: h.contentType, outcome: h.outcome, kansokuAt: h.kansokuAt, sha256: h.sha256, genCid: loaded.hokanPtr?.cid ?? null, jotai: h.outcome === 'reachable' ? 'observed' : 'not-observed' }));
  facts.moura = [...moura, ...kesson, ...hokanFacts, ...views('moura')];
  put('moura');
  return { snapshots: out, facts, loaded };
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

/** Which dataset of the epoch a table belongs to. */
export function datasetOf(table: string): string {
  const t = table.split(' ')[0];
  if (['JunbiGetsuji', 'JunbiNenji', 'JunbiSaishin', 'CoferKosei', 'SekaiShard'].includes(t)) return 'gaika-junbi';
  if (t.startsWith('Koshoku')) return 'koshoku';
  if (['ChukanRate', 'RateKansoku'].includes(t)) return 'tsuka-kawase';
  if (['Kokka', 'KokkaTsuka', 'ShushuProbe', 'Moura', 'KokkaScreen'].includes(t)) return 'jyuyo-infra';
  if (t === 'SeisaiKankei') return 'seisai';
  if (t === 'KokkaCiRegistry') return 'ci-registry';
  if (Object.keys(TRAVEL_CLASSES).includes(t) || t.startsWith('Travel')) return 'travel';
  return 'moura';
}

const kebabRow = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/-([a-z])/g, (_x, c) => c.toUpperCase()).replace(/-i$/, 'I'), Array.isArray(v) ? (v.length ? v.join(',') : null) : v === '' ? null : v]));

async function readback(store: SekaiStore, live: boolean) {
  const head = store.head();
  if (!head) throw new Error('sekai: no snapshot yet (run build)');
  const m = store.getManifest(head);
  const loaded = await loadSources();
  const { src, ext, travel, hokan } = loaded;
  const run = async (cid: string, q: string) => {
    try { return sqlRows(live ? await sekaiSqlLive(cid, q) : sekaiSqlLocal(store.load(cid), q)); }
    catch (e: any) { throw new Error(`${e?.message ?? e} (snapshot ${cid}: ${q.slice(0, 80)})`); }
  };
  const tables: Record<string, unknown>[] = [];
  const record = (table: string, snapshots: string[], source: { count: number; sha256: string }, read: { count: number; sha256: string }) => {
    const ok = source.count === read.count && source.sha256 === read.sha256;
    tables.push({ table, snapshots, sourceCount: source.count, sqlCount: read.count, sourceSha256: source.sha256, sqlSha256: read.sha256, match: ok });
    process.stdout.write(`${ok ? 'ok  ' : 'DIFF'} ${table.padEnd(26)} ${String(read.count).padStart(7)} / ${String(source.count).padStart(7)}\n`);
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
    record(table, [t.snapshot], tupleChecksum(srcT), tupleChecksum(rows.map((r) => t.cols.map((c) => r[c] ?? null))));
  }
  // SeisaiKankei / KokkaCiRegistry: their own shard snapshots (and the kokka copy) against the B2 shard rows.
  const KS: [string, string, string[]][] = [
    ['SeisaiKankei', 'seisai', ['kankeiId', 'hakkosha', 'taisho', 'sochi', 'kitei', 'hanI', 'tachiba', 'tachibaKakunin', 'shushuUrl']],
    ['SeisaiKankei', 'kokka', ['kankeiId', 'hakkosha', 'taisho', 'sochi', 'kitei', 'hanI', 'tachiba', 'tachibaKakunin', 'shushuUrl']],
    ['KokkaCiRegistry', 'ci-registry', ['registryId', 'kokkaId', 'wave', 'kankatsuKikan', 'kankatsuUrl', 'csirt', 'kakuninJotai', 'kakuninBi']],
  ];
  for (const [table, snap, cols] of KS) {
    const srcRows = (ext as any)[table].map(kebabRow);
    record(snap === 'kokka' ? `${table} (kokka copy)` : table, [snap], tupleChecksum(srcRows.map((r: any) => cols.map((c) => r[c] ?? null))), tupleChecksum((await run(m.snapshots[snap], `SELECT ${cols.join(', ')} FROM ${table}`)).map((r) => cols.map((c) => r[c] ?? null))));
  }
  // Time series: unpivot every series snapshot back to (holder, series, jiten, value).
  for (const [table, prefix, keys] of [['JunbiGetsuji', 'junbi-getsuji-', ['gaika-junbi:il-monthly']], ['JunbiNenji', 'junbi-nenji-', ['gaika-junbi:il-annual', 'gaika-junbi:wb-annual']]] as const) {
    const names = Object.keys(m.snapshots).filter((n) => n.startsWith(prefix)).sort();
    const all: Record<string, unknown>[] = [];
    for (const n of names) all.push(...await run(m.snapshots[n], `SELECT * FROM ${table}`));
    record(`${table} (cells)`, names, tupleChecksum(sourceSeriesTuples(src, [...keys])), tupleChecksum(unpivotSeries(all)));
  }
  // Travel: every class across its snapshots against the B2 shard rows (all columns).
  for (const [cls, shards] of Object.entries(travel.classes)) {
    const cols = Object.keys(OBJECT_TYPES.find((o) => o.id === cls)!.attributes);
    // the TravelShard index names the snapshots that hold the class (two classes share a snapshot group)
    const names = (await run(m.snapshots.travel, `SELECT snapshot FROM TravelShard WHERE kurasuId = '${cls}' ORDER BY snapshot`)).map((r) => String(r.snapshot));
    const all: Record<string, unknown>[] = [];
    for (const n of names) all.push(...await run(m.snapshots[n], `SELECT ${cols.join(', ')} FROM ${cls}`));
    record(cls, names, tupleChecksum(shards.flatMap((sh) => sh.rows.map((r) => travelTuple(cls, cols, r)))), tupleChecksum(all.map((r) => cols.map((c) => r[c] ?? null))));
  }
  {
    const cols = ['kurasuId', 'kensu', 'sekaiBosu', 'jotai'];
    record('TravelMoura', ['travel'], tupleChecksum(travel.coverage.map((c) => cols.map((k) => c[k] ?? null))), tupleChecksum((await run(m.snapshots.travel, `SELECT ${cols.join(', ')} FROM TravelMoura`)).map((r) => cols.map((c) => r[c] ?? null))));
  }
  {
    const cols = ['probeId', 'url', 'robots', 'status', 'outcome', 'sha256'];
    record('HokanProbe', ['moura'], tupleChecksum(hokan.map((h: any) => cols.map((c) => h[c] ?? null))), tupleChecksum((await run(m.snapshots.moura, `SELECT ${cols.join(', ')} FROM HokanProbe`)).map((r) => cols.map((c) => r[c] ?? null))));
  }
  // Derived tables: their SQL checksum is recorded for the epoch (no source counterpart).
  const derived: Record<string, { count: number; sha256: string; snapshots: string[] }> = {};
  for (const [table, snap] of [['KoshokuWaku', 'kokka'], ['JunbiSaishin', 'kokka'], ['KokkaScreen', 'kokka'], ['SekaiShard', 'kokka'], ['DatasetMoura', 'moura'], ['Kesson', 'moura'], ['TravelShard', 'travel']] as const) {
    const rows = await run(m.snapshots[snap], `SELECT * FROM ${table}`);
    const cols = Object.keys(OBJECT_TYPES.find((o) => o.id === table)!.attributes);
    derived[table] = { ...tupleChecksum(rows.map((r) => cols.map((c) => r[c] ?? null))), snapshots: [snap] };
  }
  // The coverage views over the dataset snapshots must agree with the materialised DatasetMoura rows.
  const viewChecks: Record<string, unknown>[] = [];
  {
    const view = await run(m.snapshots.kokka, EXAMPLES.find((e) => e.name === 'coverage-koshoku')!.sql);
    const mat = await run(m.snapshots.moura, `SELECT jiku, kansoku, kitai, michi, gaito FROM DatasetMoura WHERE dataset = 'koshoku' AND hyo = 'KoshokuWaku'`);
    const a = tupleChecksum(view.map((r) => [r.jiku, Number(r.kansoku), Number(r.kitai), Number(r.michi), Number(r.gaito)]));
    const b = tupleChecksum(mat.map((r) => [r.jiku, Number(r.kansoku), Number(r.kitai), Number(r.michi), Number(r.gaito)]));
    viewChecks.push({ view: 'coverage-koshoku', materialised: 'DatasetMoura koshoku', match: a.sha256 === b.sha256, rows: a.count });
    process.stdout.write(`${a.sha256 === b.sha256 ? 'ok  ' : 'DIFF'} view coverage-koshoku = DatasetMoura\n`);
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
  const allMatch = tables.every((t) => t.match) && viewChecks.every((v) => v.match);
  return {
    schema: READBACK_SCHEMA, at: new Date().toISOString(), live, url: live ? `${LIVE_URL}/ontology/sql` : null, manifestCid: head, asOf: asOfDate(loaded.pins),
    pointers: { sources: fileSha(SOURCES), kotobaShards: fileSha(KOTOBA_SHARDS), hokan: fileSha(HOKAN) },
    snapshots: m.snapshots, tables, derived, viewChecks, examples, allMatch,
    guards: { storageBackend: 'backblaze-b2', r2Used: false, piiBeyondPublicOfficeRecords: false, outreach: false, directRevenue: false, screenDistribution: 'deny-by-default', stanceParaphrasesEdited: false },
  };
}

export function extractKotoba(apexDir: string, commit: string) {
  const rel = 'ontology/domains/jyuyo-infra.kotoba';
  const r = spawnSync('git', ['-C', apexDir, 'show', `${commit}:${rel}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`sekai: git show ${commit}:${rel} failed: ${r.stderr}`);
  const inst = kotobaInstances(r.stdout, ['SeisaiKankei', 'KokkaCiRegistry']);
  return {
    source: { repo: 'network-awai/network-awai-apex', commit, path: rel, sha256: sha256(r.stdout) },
    SeisaiKankei: inst.filter((x) => x.cls === 'SeisaiKankei').map((x) => x.props),
    KokkaCiRegistry: inst.filter((x) => x.cls === 'KokkaCiRegistry').map((x) => x.props),
  };
}

/** PUT one block (raw or dag-cbor) to https://yataverse.com with the yataverse CLI; the signed receipt is verified. */
function putBlockCli(bytes: Uint8Array, codec: 'raw' | 'dag-cbor', expectCid: string): Record<string, unknown> {
  const dir = path.join(new SekaiStore().dir, 'put');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = path.join(dir, expectCid);
  fs.writeFileSync(p, bytes, { mode: 0o600 });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'put', p, '--codec', codec], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`sekai: put ${expectCid} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
  const out = JSON.parse(r.stdout);
  if (out.cid !== expectCid || out.verified !== true) throw new Error(`sekai: put ${expectCid} answered ${out.cid} verified=${out.verified}`);
  return { cid: out.cid, bytes: out.bytes, verified: out.verified, receiptVerified: out.receiptVerified ?? null };
}

async function hokanRun(): Promise<HokanRow[]> {
  const rows: HokanRow[] = [];
  for (const t of HOKAN_TARGETS) {
    const r = await guardedFetch(t.url);
    const row: HokanRow = { probeId: `${t.mokuteki}:${t.kagi}:${r.host}${new URL(t.url).pathname}`, mokuteki: t.mokuteki, kagi: t.kagi, url: t.url, host: r.host, robots: r.robots, status: r.status, contentType: r.contentType, outcome: r.outcome, kansokuAt: r.kansokuAt, sha256: r.sha256 };
    if (r.body && t.kagi === 'nbu') Object.assign(row, nbuCurrencies(r.body));
    if (r.body && t.kagi === 'cbu') Object.assign(row, cbuCurrencies(r.body));
    rows.push(row);
    process.stdout.write(`${r.outcome.padEnd(24)} robots ${r.robots.padEnd(10)} ${t.url}\n`);
  }
  return rows;
}

export function check(): string[] {
  const errs: string[] = [];
  if (!fs.existsSync(KOTOBA) || fs.readFileSync(KOTOBA, 'utf8') !== toKotoba()) errs.push('ontology/sekai/sekai.kotoba drifted from src/sekai.mts (run: node scripts/sekai.mts kotoba)');
  const pins = readJson(SOURCES) as SourcesFile;
  if (fs.existsSync(EXTRACTED)) errs.push('jyuyo-infra-instances.json is back in the repository: SeisaiKankei / KokkaCiRegistry rows live in their B2 shards (kotoba-shards.json)');
  if (!fs.existsSync(KOTOBA_SHARDS)) errs.push('ontology/sekai/kotoba-shards.json is missing');
  else {
    const ks = readJson(KOTOBA_SHARDS) as KotobaShards;
    if (ks.schema !== KOTOBA_SHARDS_SCHEMA) errs.push('kotoba-shards.json schema');
    if (ks.origin.commit !== pins.apexCommit || ks.origin.sha256 !== pins.kotoba.sha256) errs.push('kotoba-shards.json origin does not match the pinned apex commit / sha256 in sources.json');
    for (const k of ['SeisaiKankei', 'KokkaCiRegistry'] as const) if (ks.shards[k].rows !== pins.kotoba.extracted[k]) errs.push(`${k}: shard has ${ks.shards[k].rows} rows, sources.json pins ${pins.kotoba.extracted[k]}`);
  }
  if (!fs.existsSync(RECEIPT)) { errs.push('readback-receipt.json is missing'); return errs; }
  const rc = readJson(RECEIPT);
  if (rc.schema !== READBACK_SCHEMA) errs.push('readback receipt schema');
  if (!rc.allMatch) errs.push('readback receipt records a count / checksum mismatch');
  if (!rc.live) errs.push('readback receipt is not a live readback');
  if (rc.examples.some((e: any) => e.error)) errs.push('readback receipt records a failing example query');
  const known = new Set(OBJECT_TYPES.map((o) => o.id));
  for (const t of rc.tables) if (!known.has(String(t.table).split(' ')[0])) errs.push(`receipt table ${t.table} is not an ObjectType`);
  for (const name of Object.keys(rc.snapshots)) if (!Object.keys(SNAPSHOT_TYPES).some((p) => name === p || name.startsWith(`${p}-`))) errs.push(`receipt snapshot ${name} is unknown`);
  if (rc.guards?.r2Used !== false || rc.guards?.storageBackend !== 'backblaze-b2') errs.push('receipt guards: storage must be B2, never R2');
  // The pointers the receipt read must be the pointers in the repository now (a new pin without a new readback is drift).
  for (const [k, p] of [['sources', SOURCES], ['kotobaShards', KOTOBA_SHARDS], ['hokan', HOKAN]] as const) if ((rc.pointers?.[k] ?? null) !== fileSha(p)) errs.push(`${path.basename(p)} changed after the last readback (rebuild, publish, readback --live, canon)`);
  // canonical.json is the SQL snapshot pointer: every table count and sha256 must equal the live readback.
  if (!fs.existsSync(CANONICAL)) { errs.push('canonical.json is missing'); return errs; }
  const cn = readJson(CANONICAL) as Canonical & { readbackAt?: string; snapshots?: Record<string, string> };
  if (cn.schema !== CANONICAL_SCHEMA) errs.push('canonical.json schema');
  if (cn.history?.[0]?.epoch !== cn.head) errs.push('canonical.json head is not the newest history entry');
  for (let i = 0; i + 1 < (cn.history?.length ?? 0); i++) if (cn.history[i].prev !== cn.history[i + 1].epoch) errs.push(`canonical.json history is not a chain at ${i}`);
  if (cn.readbackAt !== rc.at) errs.push('canonical.json was not written from the current readback receipt (run: node scripts/sekai.mts canon)');
  if (JSON.stringify(cn.snapshots ?? {}) !== JSON.stringify(rc.snapshots)) errs.push('canonical.json snapshots differ from the readback receipt');
  const sums = epochTables(rc);
  for (const [t, s] of Object.entries(sums)) {
    const c = cn.datasets?.[datasetOf(t)]?.tables?.[t];
    if (!c || c.count !== s.count || c.sha256 !== s.sha256) errs.push(`canonical.json ${t} does not match the SQL readback (${c?.count ?? 'none'} vs ${s.count})`);
  }
  if (fs.existsSync(GAP_REGISTER)) {
    const g = readJson(GAP_REGISTER);
    if (g.schema !== GAP_REGISTER_SCHEMA || g.epoch !== cn.head) errs.push('gap-register.json is not the export of the canonical head');
    if (g.gaps.length !== sums.Kesson?.count) errs.push(`gap-register.json has ${g.gaps.length} gaps, the Kesson table ${sums.Kesson?.count}`);
  } else errs.push('gap-register.json is missing');
  return errs;
}

/** Per-table count + sha256 of the SQL rows, from a readback receipt (source-matched tables and derived tables). */
export function epochTables(rc: any): Record<string, { count: number; sha256: string; snapshots: string[] }> {
  const out: Record<string, { count: number; sha256: string; snapshots: string[] }> = {};
  for (const t of rc.tables) out[String(t.table)] = { count: t.sqlCount, sha256: t.sqlSha256, snapshots: t.snapshots };
  for (const [t, s] of Object.entries<any>(rc.derived ?? {})) out[t] = s;
  return out;
}

async function liveCheck(): Promise<string[]> {
  const errs: string[] = [];
  const cn = readJson(CANONICAL) as Canonical & { snapshots: Record<string, string> };
  for (const h of cn.history) {
    try {
      const e = decodeEpoch(await (await import('../src/sekai.mts')).fetchBlock(h.epoch));
      if (e.schema !== EPOCH_SCHEMA) errs.push(`epoch ${h.epoch} schema`);
      if (e.prev !== h.prev) errs.push(`epoch ${h.epoch} prev differs from canonical.json`);
      // every snapshot of every epoch must still be on B2 (rollback)
      for (const [name, cid] of Object.entries(Object.assign({}, ...Object.values(e.datasets).map((d) => d.snapshots)) as Record<string, string>)) {
        const r = await fetch(new URL(`/ipfs/${cid}`, LIVE_URL), { method: 'HEAD', signal: AbortSignal.timeout(30_000) });
        if (r.status !== 200) errs.push(`epoch ${h.epoch.slice(0, 16)}… snapshot ${name} HTTP ${r.status}`);
      }
    } catch (x: any) { errs.push(`epoch ${h.epoch}: ${x?.message ?? x}`); }
  }
  return errs;
}

/** Collector receipts in network-awai-apex that this dataset pins (collector -> receipt path). */
export const RECEIPTS: Record<string, string> = {
  'gaika-junbi': 'ontology/evidence/gaika-junbi-receipt.json', koshoku: 'ontology/evidence/koshoku-receipt.json',
  'tsuka-kawase': 'ontology/evidence/tsuka-rates-receipt.json', 'jyuyo-infra': 'ontology/evidence/jyuyo-infra-receipt.json',
  travel: 'ontology/evidence/travel-collector-receipt.json',
};

/** Pin the newest persisted collector runs (manifest CID + runId) from an apex checkout; returns the collectors that changed. */
export function pinFromApex(apexDir: string): string[] {
  if (!apexDir) throw new Error('usage: sekai pin --apex <network-awai-apex checkout>');
  const pins = readJson(SOURCES) as SourcesFile;
  const changed: string[] = [];
  for (const [collector, rel] of Object.entries(RECEIPTS)) {
    const rc = readJson(path.join(apexDir, rel));
    if (rc.mode !== 'validate-and-execute' || !rc.manifestCid || !/^bafy/.test(rc.manifestCid)) throw new Error(`sekai: ${rel} is not a persisted run`);
    const pin = collector === 'travel' ? pins.travel : pins.manifests.find((m) => m.collector === collector)!;
    if (pin.manifestCid !== rc.manifestCid) { pin.manifestCid = rc.manifestCid; pin.runId = rc.runId; changed.push(collector); }
    if (collector === 'koshoku' && rc.listDates) pins.listDates = rc.listDates;
  }
  fs.writeFileSync(SOURCES, JSON.stringify(pins, null, 2) + '\n');
  return changed;
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos.shift();
  const store = new SekaiStore();
  switch (cmd) {
    case 'import': {
      // One-time move of SeisaiKankei / KokkaCiRegistry rows from kotoba instances to their own B2 shards.
      const pins = readJson(SOURCES) as SourcesFile;
      const ex = flags.apex ? extractKotoba(String(flags.apex), pins.apexCommit) : (() => { const e = readJson(EXTRACTED); return { source: e.source, SeisaiKankei: e.SeisaiKankei, KokkaCiRegistry: e.KokkaCiRegistry }; })();
      if (ex.source.commit !== pins.apexCommit || ex.source.sha256 !== pins.kotoba.sha256) throw new Error('sekai: import source does not match the pinned apex commit / sha256');
      const prev = fs.existsSync(KOTOBA_SHARDS) ? (readJson(KOTOBA_SHARDS) as KotobaShards).shards : null;
      const shards: Record<string, ShardPointer> = {};
      for (const k of ['SeisaiKankei', 'KokkaCiRegistry'] as const) {
        const sp = shardPointer(ex[k]);
        putBlockCli(sp.data, 'raw', sp.cid);
        mustVerify(sp.cid, sp.data);
        shards[k] = { cid: sp.cid, rows: sp.rows, bytes: sp.bytes, sha256: sp.sha256 };
        process.stdout.write(`put  ${k} ${sp.rows} rows ${sp.cid}\n`);
      }
      const ks: KotobaShards = { schema: KOTOBA_SHARDS_SCHEMA, origin: ex.source, importedAt: new Date().toISOString(), shards: shards as KotobaShards['shards'], prev };
      fs.writeFileSync(KOTOBA_SHARDS, JSON.stringify(ks, null, 2) + '\n');
      if (fs.existsSync(EXTRACTED)) fs.rmSync(EXTRACTED);
      return;
    }
    case 'hokan': {
      const rows = await hokanRun();
      const sp = shardPointer(rows as unknown as Record<string, unknown>[]);
      putBlockCli(sp.data, 'raw', sp.cid);
      const prev = fs.existsSync(HOKAN) ? readJson(HOKAN).shard : null;
      fs.writeFileSync(HOKAN, JSON.stringify({ schema: HOKAN_SCHEMA, at: new Date().toISOString(), shard: { cid: sp.cid, rows: sp.rows, bytes: sp.bytes, sha256: sp.sha256 }, prev,
        guards: { httpsOnly: true, ssrfGuard: true, robotsTxtRespected: true, redirectsFollowed: false, byteCap: 4 * 1024 * 1024, bodiesHeld: 0, piiExcluded: true, r2Used: false, storageBackend: 'backblaze-b2' } }, null, 2) + '\n');
      process.stdout.write(`put  hokan ${sp.rows} probes ${sp.cid}\n`);
      return;
    }
    case 'pin': {
      const changed = pinFromApex(String(flags.apex || ''));
      process.stdout.write(JSON.stringify({ changed }, null, 2) + '\n');
      return;
    }
    case 'sync': {
      // The canonical write path after a collector run: the SQL epoch is the primary output, the repo keeps pointers.
      const changed = pinFromApex(String(flags.apex || ''));
      const step = (args: string[]) => {
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' });
        if (r.status !== 0) throw new Error(`sekai: sync step ${args.join(' ')} failed`);
      };
      for (const args of [['build'], ['publish'], ['readback', '--live'], ['canon']]) step(args);
      process.stdout.write(JSON.stringify({ changed, canonical: readJson(CANONICAL).head }, null, 2) + '\n');
      return;
    }
    case 'kotoba': {
      if (flags.check) { if (fs.readFileSync(KOTOBA, 'utf8') !== toKotoba()) { process.stderr.write('sekai: sekai.kotoba drifted\n'); process.exit(1); } return; }
      fs.writeFileSync(KOTOBA, toKotoba());
      return;
    }
    case 'check': {
      const errs = check();
      if (flags.live) errs.push(...await liveCheck());
      for (const e of errs) process.stderr.write(`sekai: ${e}\n`);
      if (errs.length) process.exit(1);
      process.stdout.write(`sekai: no drift${flags.live ? ' (every epoch and snapshot read back from B2)' : ''}\n`);
      return;
    }
    case 'build': {
      const res = await buildAll(store);
      const counts: Record<string, number> = {};
      for (const s of Object.values(res.snapshots)) for (const [t, n] of Object.entries(s.types)) if (t !== 'Kokka' || !counts.Kokka) counts[t] = (counts[t] ?? 0) + n;
      const cid = store.putManifest({ schema: MANIFEST_SCHEMA, at: new Date().toISOString(), prev: store.head(), sources: sha256(fs.readFileSync(SOURCES)), snapshots: Object.fromEntries(Object.entries(res.snapshots).map(([k, v]) => [k, v.basisCid])), counts, published: null });
      process.stdout.write(JSON.stringify({ manifestCid: cid, counts, snapshots: Object.fromEntries(Object.entries(res.snapshots).map(([k, v]) => [k, { basisCid: v.basisCid, facts: v.facts, quads: v.quads, carBytes: v.carBytes }])) }, null, 2) + '\n');
      return;
    }
    case 'sql': {
      if (!pos.length) throw new Error('usage: sekai sql "<SQL>" [--snapshot kokka|moura|seisai|ci-registry|travel|koshoku|kansoku|cofer|junbi-getsuji-NN|junbi-nenji-NN|travel-kuko-NN|shard:getsuji:JP] [--live] [--cid CID]');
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
      // --shard i/n: publish every n-th snapshot only, so several processes can upload in parallel (each skips what B2 has)
      const [si, sn] = String(flags.shard || '0/1').split('/').map(Number);
      const order = Object.entries(m.snapshots).filter((_x, i) => i % sn === si);
      if (flags.reverse) order.reverse();
      for (const [name, cid] of order) {
        // skip only when every block of the snapshot is on B2: a root alone can be present after a partial upload
        const blocks = parseCar(new Uint8Array(fs.readFileSync(store.carPath(cid)))).blocks.map((b) => b.cid);
        const present = await Promise.all(blocks.map((b) => fetch(new URL(`/ipfs/${b}`, LIVE_URL), { method: 'HEAD', signal: AbortSignal.timeout(30_000) }).then((r) => r.status === 200).catch(() => false)));
        const has = present.every(Boolean);
        if (has) { receipts[name] = { basisCid: cid, alreadyPersisted: true }; process.stdout.write(`have ${name} ${cid}\n`); continue; }
        const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', store.carPath(cid)], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`sekai: car-put ${name} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
        const receipt = JSON.parse(r.stdout);
        receipts[name] = { basisCid: cid, blocks: receipt.blocks?.length ?? receipt.blocks, verified: receipt.verified };
        process.stdout.write(`put  ${name} ${cid}\n`);
      }
      const at = new Date().toISOString();
      const cid = store.putManifest({ ...m, at, prev: head, published: { url: LIVE_URL, at } });
      process.stdout.write(JSON.stringify({ manifestCid: cid, snapshots: Object.keys(receipts).length }, null, 2) + '\n');
      return;
    }
    case 'readback': {
      const rc = await readback(store, !!flags.live);
      if (flags.live) fs.writeFileSync(RECEIPT, JSON.stringify(rc, null, 2) + '\n');
      else process.stdout.write(JSON.stringify({ allMatch: rc.allMatch }) + '\n');
      if (!rc.allMatch || rc.examples.some((e: any) => e.error)) process.exitCode = 1;
      return;
    }
    case 'canon': {
      // Append an epoch for the current live readback; the previous head stays readable (rollback).
      const rc = readJson(RECEIPT);
      if (!rc.live || !rc.allMatch) throw new Error('sekai: canon needs a live readback where every table matches');
      const pins = readJson(SOURCES) as SourcesFile;
      const ks = readJson(KOTOBA_SHARDS) as KotobaShards;
      const hp = fs.existsSync(HOKAN) ? readJson(HOKAN) : null;
      const prev = fs.existsSync(CANONICAL) ? readJson(CANONICAL) as Canonical : null;
      const datasets: Epoch['datasets'] = {};
      for (const [ds, prefixes] of Object.entries(DATASETS)) {
        const snaps: Record<string, string> = {};
        for (const [name, cid] of Object.entries<string>(rc.snapshots)) if (prefixes.some((p) => name === p || (name.startsWith(`${p}-`) && /-\d{2}$/.test(name)))) snaps[name] = cid;
        datasets[ds] = { snapshots: snaps };
      }
      const epoch: Epoch = {
        schema: EPOCH_SCHEMA, asOf: rc.asOf, at: new Date().toISOString(), prev: prev?.head ?? null,
        classes: { repo: 'network-awai/network-awai-apex', commit: pins.apexCommit },
        sources: { sha256: sha256(fs.readFileSync(SOURCES)), manifests: Object.fromEntries([...pins.manifests, pins.travel].map((m) => [m.collector, m.manifestCid])), travel: pins.travel.manifestCid, kotobaShards: { SeisaiKankei: ks.shards.SeisaiKankei.cid, KokkaCiRegistry: ks.shards.KokkaCiRegistry.cid }, hokan: hp?.shard.cid ?? null },
        datasets, tables: epochTables(rc), readback: { allMatch: rc.allMatch, live: rc.live, at: rc.at }, guards: { storageBackend: 'backblaze-b2', r2Used: false },
      };
      const { cid, bytes } = encodeEpoch(epoch);
      putBlockCli(bytes, 'dag-cbor', cid);
      // What network-awai-apex may still carry as kotoba instances of these rows: an export, checked by id set.
      const kotobaExports: Record<string, { count: number; idsSha256: string; shard: string }> = {};
      for (const [k, idKey] of [['SeisaiKankei', 'kankei-id'], ['KokkaCiRegistry', 'registry-id']] as const) {
        const rows = await readShard(ks.shards[k], { url: pins.target });
        kotobaExports[k] = { count: rows.length, idsSha256: sha256(rows.map((r) => String(r[idKey])).sort().join('\n')), shard: ks.shards[k].cid };
      }
      const cn = { ...canonicalPointer(prev, cid, epoch, datasetOf), readbackAt: rc.at, sourcesSha256: epoch.sources.sha256, sources: epoch.sources, kotobaExports, snapshots: rc.snapshots };
      fs.writeFileSync(CANONICAL, JSON.stringify(cn, null, 2) + '\n');
      // The gap register: a generated export of the Kesson table of this epoch (live SQL on the moura snapshot).
      const gaps = sqlRows(await sekaiSqlLive(rc.snapshots.moura, `SELECT dataset, hyo, kagi, kokkaId, kessonCode, riyu, genten, kijunBi, keikaNissu, hokanKekka, hokanUrl, jotai FROM Kesson ORDER BY dataset, hyo, kagi`));
      const cov = sqlRows(await sekaiSqlLive(rc.snapshots.moura, EXAMPLES.find((e) => e.name === 'coverage-all')!.sql));
      fs.writeFileSync(GAP_REGISTER, JSON.stringify({ schema: GAP_REGISTER_SCHEMA, generated: 'node scripts/sekai.mts canon (live SQL on the moura snapshot); do not edit', epoch: cid, asOf: epoch.asOf, moura: rc.snapshots.moura, coverage: cov, gaps }, null, 1) + '\n');
      process.stdout.write(JSON.stringify({ epoch: cid, prev: epoch.prev, asOf: epoch.asOf, tables: Object.keys(epoch.tables).length, gaps: gaps.length }, null, 2) + '\n');
      return;
    }
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 18).map((x) => x.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { process.stderr.write(`sekai: ${e?.stack ?? e}\n`); process.exit(1); });
