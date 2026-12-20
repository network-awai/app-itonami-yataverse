#!/usr/bin/env node
// network-awai-apex domain modules in Yataverse Ontology SQL (codex:kotoba-domains-sql, codex:kotoba-domains-sql-all).
//
//   node scripts/kotoba-domains.mts build --apex DIR --module NAME|all [--commit REV]
//        read ontology/domains/NAME.kotoba at DIR's REV (default HEAD) -> verified snapshot (local)
//   node scripts/kotoba-domains.mts publish --module NAME|all
//        car-put the snapshot to https://yataverse.com (B2, signed storage receipt verified)
//   node scripts/kotoba-domains.mts readback --apex DIR --module NAME|all [--commit REV] --live
//        every table vs the module by count and sha256 over the declared columns, the relation joins and the
//        observed-data relation -> ontology/kotoba-domains/NAME.readback.json and registry.json
//   node scripts/kotoba-domains.mts check [--apex DIR] [--live]
//        offline drift: registry vs readback files. --apex: every apex domain module is persisted at its current
//        sha256 or pending with a reason, and no registry module is gone. --live: every snapshot answers on yataverse.com.
//
// The kotoba module stays canonical and is never edited here. Storage is B2 only (never R2).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDomainSnapshot, domainSnapshotInput, parseModule, tupleChecksum, type KModule, type ObservedRelation, type Provenance } from '../src/kotoba-domain-sql.mts';
import { executeSql } from '../src/ontology-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';

process.removeAllListeners('warning');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIR = path.join(ROOT, 'ontology/kotoba-domains');
export const REGISTRY = path.join(DIR, 'registry.json');
export const REGISTRY_SCHEMA = 'yataverse.kotoba-domains.registry/v1';
export const READBACK_SCHEMA = 'yataverse.kotoba-domains.readback/v1';
const LIVE_URL = 'https://yataverse.com';
const SEKAI_CANONICAL = path.join(ROOT, 'ontology/sekai/canonical.json');
const STORE = process.env.YATAVERSE_KOTOBA_DOMAINS_DIR ?? path.join(os.homedir(), '.local/share/yataverse/kotoba-domains');
const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha256 = (b: string | Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

export interface RegistryModule {
  repo: string; commit: string; path: string; sha256: string;
  basisCid: string;
  /** CID of the signed storage receipt the car-put returned (verified by the client). */
  receiptCid: string | null;
  counts: Record<string, number>;
  /** Only for a module whose observed rows are canonical in the sekai SQL epoch: the epoch and the related tables. */
  observedCanonical?: { epoch: string; asOf: string; datasets: string[]; tables: number };
  readback: string;
  readbackSha256: string;
}
export interface Registry {
  schema: string;
  /** Modules persisted to SQL: the pinned source and the snapshot. */
  modules: Record<string, RegistryModule>;
  /** Domain modules not (yet) in SQL, each with the reason. A module in neither list fails `check --apex`. */
  pending: Record<string, string>;
}

/**
 * Domain modules whose observed rows are canonical in the sekai SQL epoch, by sekai dataset
 * (docs/sekai-ontology-sql.md). Their snapshots relate to the epoch and never copy its rows.
 */
export const SEKAI_DATASETS: Record<string, string[]> = {
  'gaika-junbi': ['gaika-junbi'],
  'jyuyo-infra': ['jyuyo-infra', 'seisai', 'ci-registry'],
  koshoku: ['koshoku'],
  'travel-collector': ['travel'],
  'tsuka-kawase': ['tsuka-kawase'],
};

/** The sekai epoch a module relates to, as ontology/sekai/canonical.json names it (head), with its readback counts. */
export function observedRelation(name: string, canonical = readJson(SEKAI_CANONICAL)): ObservedRelation | undefined {
  const ds = SEKAI_DATASETS[name];
  if (!ds) return undefined;
  const tables: ObservedRelation['tables'] = [];
  for (const d of ds) {
    const t = canonical.datasets?.[d]?.tables;
    if (!t || !Object.keys(t).length) throw new Error(`kotoba-domains: sekai dataset ${d} has no tables in ontology/sekai/canonical.json`);
    for (const [table, v] of Object.entries(t) as [string, { count: number; sha256: string }][]) tables.push({ dataset: d, table, count: v.count, sha256: v.sha256 });
  }
  return { epoch: canonical.head, asOf: canonical.asOf, tables };
}

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); if (['live'].includes(k)) flags[k] = true; else flags[k] = argv[++i] ?? ''; } else pos.push(a); }
  return { pos, flags };
}

function readModule(apexDir: string, name: string, rev = 'HEAD') {
  const rel = `ontology/domains/${name}.kotoba`;
  const commit = spawnSync('git', ['-C', apexDir, 'rev-parse', '--verify', `${rev}^{commit}`], { encoding: 'utf8' }).stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`kotoba-domains: ${apexDir} has no commit ${rev}`);
  const r = spawnSync('git', ['-C', apexDir, 'show', `${commit}:${rel}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`kotoba-domains: git show ${commit}:${rel} failed: ${r.stderr}`);
  return { text: r.stdout, prov: { repo: 'network-awai/network-awai-apex', commit, path: rel, sha256: sha256(r.stdout) } };
}

function apexDomains(apexDir: string, rev = 'HEAD'): Record<string, string> {
  const r = spawnSync('git', ['-C', apexDir, 'ls-tree', '--name-only', rev, 'ontology/domains/'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`kotoba-domains: git ls-tree ${rev} ontology/domains failed: ${r.stderr}`);
  const out: Record<string, string> = {};
  for (const f of r.stdout.split('\n').filter((x) => /^ontology\/domains\/[^/]+\.kotoba$/.test(x))) {
    const name = path.basename(f, '.kotoba');
    out[name] = readModule(apexDir, name, rev).prov.sha256;
  }
  return out;
}

/** A value as the snapshot stores it: '' and [] are NULL, lists comma-joined, maps JSON text. */
const norm = (v: unknown) => v === undefined || v === '' ? null : Array.isArray(v) ? (v.length ? v.map((y) => (typeof y === 'object' ? JSON.stringify(y) : String(y))).join(',') : null) : typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
const camel = (k: string) => k.replace(/-([a-z0-9])/g, (_x, c) => c.toUpperCase());

/** Per class: the instance ids and every declared column, as the module states them (for the readback). */
function moduleTuples(mod: KModule, cls: string, cols: string[]) {
  return mod.instances.filter((x) => x.cls === cls).map((x) => {
    const p = Object.fromEntries(Object.entries(x.props).map(([k, v]) => [camel(k), v]));
    return cols.map((c) => norm(p[c]));
  });
}

/**
 * Representative queries, the same for every module: the schema metadata, one join per relation whose foreign key
 * is a single-valued column, and the observed-data relation. Each carries the result the module implies.
 */
export function moduleQueries(mod: KModule, observed?: ObservedRelation) {
  const qs: { name: string; sql: string; expectedRows?: number; expectedN?: number }[] = [
    { name: 'classes-with-instance-counts', sql: `SELECT apiName, instances FROM KotobaKurasu ORDER BY apiName`, expectedRows: mod.classes.length },
    { name: 'relations', sql: `SELECT relationId, fromClass, toClass, foreignKeyColumn FROM KotobaKankei ORDER BY relationId`, expectedRows: mod.relations.length },
  ];
  const local = (kw: string) => kw.slice(kw.lastIndexOf('/') + 1).replace(/^:/, '');
  const cls = (id: string) => mod.classes.find((c) => c.id === id);
  const prop = (clsId: string, col: string) => mod.properties.find((p) => p.domain === clsId && camel(p.name) === col);
  const kw = (x: string | null) => (x ?? '').replace(/^:/, '');
  const pk = (clsId: string) => mod.properties.find((p) => p.domain === clsId && kw(p.identityRole) === 'primary-key');
  const single = (p?: { cardinality: string }) => !!p && (kw(p.cardinality) === 'one' || kw(p.cardinality) === 'zero-or-one');
  const values = (c: string, col: string) => mod.instances.filter((x) => x.cls === c).map((x) => norm(Object.fromEntries(Object.entries(x.props).map(([k, v]) => [camel(k), v]))[col]));
  for (const r of mod.relations) {
    if (!r.foreignKey) continue;
    const fk = camel(local(r.foreignKey));
    const from = cls(r.domain), to = cls(r.range);
    if (!from || !to) continue;
    // the foreign key is a property of the relation's domain (the usual case) or of its range, named by id or by column
    const fkProp = mod.properties.find((p) => p.id === r.foreignKey && (p.domain === from.id || p.domain === to.id)) ?? prop(from.id, fk) ?? prop(to.id, fk);
    if (!fkProp) continue;
    const [a, b] = fkProp.domain === from.id ? [from, to] : [to, from];
    const key = pk(b.id);
    if (!key || !single(fkProp)) continue;
    const kcol = camel(key.name);
    const bv = values(b.name, kcol);
    const n = values(a.name, fk).reduce((acc: number, v) => acc + (v === null ? 0 : bv.filter((w) => w === v).length), 0);
    qs.push({ name: `join:${local(r.id)}`, sql: `SELECT COUNT(*) AS n FROM ${a.name} f JOIN ${b.name} t ON t.${kcol} = f.${fk}`, expectedN: n });
  }
  if (observed?.tables.length) qs.push({ name: 'observed-data-canonical-in-sekai', sql: `SELECT dataset, sekaiTable, apiName, sekaiCount, moduleInstances, role FROM KotobaKansoku ORDER BY dataset, sekaiTable`, expectedRows: observed.tables.length });
  return qs;
}

async function sqlLive(cid: string, query: string) {
  const res = await fetch(new URL('/ontology/sql', LIVE_URL), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid, query }), signal: AbortSignal.timeout(90_000) });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(`kotoba-domains: live SQL HTTP ${res.status} ${JSON.stringify(body?.error ?? '')}`);
  return body;
}
function rows(res: any): Record<string, unknown>[] {
  if (Array.isArray(res?.rows) && res.rows.length && Array.isArray(res.rows[0]) && Array.isArray(res.columns)) {
    const cols = res.columns.map((c: any) => (typeof c === 'string' ? c : c.name));
    return res.rows.map((r: unknown[]) => Object.fromEntries(cols.map((c: string, i: number) => [c, r[i]])));
  }
  return res?.rows ?? res?.result?.rows ?? [];
}

/**
 * Offline drift. `apex` maps each apex domain module to its sha256 at the apex HEAD (or is a plain list of names):
 * a module in neither list, a module whose sha256 changed, and a registry module the apex no longer has all fail.
 */
export function check(apex?: string[] | Record<string, string>, opts: { registry?: Registry; readback?: (rel: string) => string | null; canonical?: any } = {}): string[] {
  const errs: string[] = [];
  if (!opts.registry && !fs.existsSync(REGISTRY)) return ['ontology/kotoba-domains/registry.json is missing'];
  const reg = opts.registry ?? (readJson(REGISTRY) as Registry);
  const readRb = opts.readback ?? ((rel: string) => { const p = path.join(ROOT, rel); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; });
  const canonical = opts.canonical ?? readJson(SEKAI_CANONICAL);
  if (reg.schema !== REGISTRY_SCHEMA) errs.push('registry schema');
  for (const [name, m] of Object.entries(reg.modules)) {
    const text = readRb(m.readback);
    if (text === null) { errs.push(`${name}: readback ${m.readback} is missing`); continue; }
    if (sha256(text) !== m.readbackSha256) errs.push(`${name}: readback ${m.readback} differs from the sha256 the registry pins`);
    const rb = JSON.parse(text);
    if (rb.schema !== READBACK_SCHEMA || !rb.live || !rb.allMatch) errs.push(`${name}: the readback is not a live readback where every table matches`);
    if (m.path !== `ontology/domains/${name}.kotoba`) errs.push(`${name}: the registry pins ${m.path}`);
    if (rb.basisCid !== m.basisCid || rb.source?.sha256 !== m.sha256 || rb.source?.commit !== m.commit || rb.source?.path !== m.path) errs.push(`${name}: registry and readback name different snapshots or sources`);
    if (!m.receiptCid || rb.receiptCid !== m.receiptCid) errs.push(`${name}: no verified B2 storage receipt is pinned`);
    if (rb.queries?.some((q: any) => q.error || q.match === false)) errs.push(`${name}: a representative query failed or differs from the module`);
    if (rb.guards?.r2Used !== false || rb.guards?.storageBackend !== 'backblaze-b2') errs.push(`${name}: storage must be B2, never R2`);
    if (rb.guards?.observationsInvented !== false || rb.guards?.canonicalModuleEdited !== false) errs.push(`${name}: the readback guards are not all held`);
    const classRows = (rb.classes ?? []).filter((c: any) => !String(c.objectType).startsWith('Kotoba'));
    const meta = Object.fromEntries((rb.classes ?? []).filter((c: any) => String(c.objectType).startsWith('Kotoba')).map((c: any) => [c.objectType, c.sqlCount]));
    const instances = classRows.reduce((a: number, c: any) => a + c.sqlCount, 0);
    const want: Record<string, number> = { instances, KotobaKurasu: meta.KotobaKurasu, KotobaZokusei: meta.KotobaZokusei, KotobaKankei: meta.KotobaKankei, tables: classRows.length };
    for (const [k, v] of Object.entries(want)) if (m.counts?.[k] !== v) errs.push(`${name}: registry count ${k}=${m.counts?.[k]} but the readback has ${v}`);
    if (classRows.length !== meta.KotobaKurasu) errs.push(`${name}: ${classRows.length} class tables were read back for ${meta.KotobaKurasu} classes`);
    // the relationship to the observed-data canonical snapshot
    const ds = SEKAI_DATASETS[name];
    if (ds) {
      const o = m.observedCanonical;
      if (!o || rb.observedCanonical?.epoch !== o.epoch) errs.push(`${name}: observed rows are canonical in the sekai SQL epoch, but no relation to the epoch is recorded`);
      else {
        if (!(canonical.history ?? []).some((h: any) => h.epoch === o.epoch)) errs.push(`${name}: sekai epoch ${o.epoch} is not in ontology/sekai/canonical.json`);
        if (JSON.stringify(o.datasets) !== JSON.stringify(ds)) errs.push(`${name}: related sekai datasets ${o.datasets} differ from ${ds}`);
        if (o.epoch === canonical.head) {
          const tables = (rb.observedCanonical?.tables ?? []) as any[];
          const now = ds.flatMap((d) => Object.entries(canonical.datasets?.[d]?.tables ?? {}).map(([t, v]: [string, any]) => `${d}/${t}=${v.count}:${v.sha256}`)).sort();
          if (JSON.stringify(tables.map((t) => `${t.dataset}/${t.table}=${t.count}:${t.sha256}`).sort()) !== JSON.stringify(now)) errs.push(`${name}: the recorded sekai tables differ from the head epoch's readback`);
        }
        if (meta.KotobaKansoku !== o.tables || m.counts?.KotobaKansoku !== o.tables) errs.push(`${name}: KotobaKansoku holds ${meta.KotobaKansoku} rows for ${o.tables} sekai tables`);
      }
      if (rb.guards?.sekaiRowsCopied !== false) errs.push(`${name}: the snapshot must not copy sekai observation rows`);
    } else if (m.observedCanonical || meta.KotobaKansoku !== undefined) errs.push(`${name}: has an observed-data relation but no sekai dataset`);
    if (name in reg.pending) errs.push(`${name} is both persisted and pending`);
  }
  for (const [name, why] of Object.entries(reg.pending)) if (typeof why !== 'string' || !why.trim()) errs.push(`${name}: pending without a reason`);
  if (apex) {
    const shas = Array.isArray(apex) ? null : apex;
    const names = Array.isArray(apex) ? apex : Object.keys(apex);
    for (const d of names) {
      if (!(d in reg.modules) && !(d in reg.pending)) errs.push(`apex domain module ${d} is neither in Yataverse Ontology SQL nor listed as pending with a reason`);
      else if (shas && d in reg.modules && reg.modules[d].sha256 !== shas[d]) errs.push(`apex domain module ${d} changed: the registry pins sha256 ${reg.modules[d].sha256.slice(0, 12)}, apex has ${shas[d].slice(0, 12)}; run build, publish and readback again`);
    }
    for (const d of [...Object.keys(reg.modules), ...Object.keys(reg.pending)]) if (!names.includes(d)) errs.push(`${d} is in the registry but apex has no ontology/domains/${d}.kotoba`);
  }
  return errs;
}

/** Live: every registered snapshot answers on yataverse.com with the pinned source and counts. */
async function checkLive(reg: Registry) {
  const errs: string[] = [];
  for (const [name, m] of Object.entries(reg.modules)) {
    try {
      const k = rows(await sqlLive(m.basisCid, `SELECT path, commit, sha256, classes, properties, relations, instances FROM KotobaModule`))[0] ?? {};
      if (k.path !== m.path || k.commit !== m.commit || k.sha256 !== m.sha256) errs.push(`${name}: live KotobaModule names ${k.path} ${k.commit} ${k.sha256}`);
      for (const [col, key] of [['classes', 'KotobaKurasu'], ['properties', 'KotobaZokusei'], ['relations', 'KotobaKankei'], ['instances', 'instances']] as const) if (Number(k[col]) !== m.counts[key]) errs.push(`${name}: live ${col}=${k[col]}, registry ${m.counts[key]}`);
      process.stdout.write(`live ${name.padEnd(24)} ${m.basisCid}\n`);
    } catch (e: any) { errs.push(`${name}: ${e?.message ?? e}`); }
  }
  return errs;
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos[0];
  const rev = String(flags.commit || 'HEAD');
  const carPath = (cid: string) => path.join(STORE, `${cid}.car`);
  const statePath = (name: string) => path.join(STORE, `${name}.json`);
  const modules = (): string[] => {
    const m = String(flags.module || '');
    if (!m) throw new Error('kotoba-domains: --module NAME or --module all');
    if (m !== 'all') return m.split(',');
    if (!flags.apex) throw new Error('kotoba-domains: --module all needs --apex DIR');
    return Object.keys(apexDomains(String(flags.apex), rev));
  };
  switch (cmd) {
    case 'build': {
      for (const name of modules()) {
        const { text, prov } = readModule(String(flags.apex), name, rev);
        const snap = buildDomainSnapshot(parseModule(text), prov, observedRelation(name));
        fs.mkdirSync(STORE, { recursive: true, mode: 0o700 });
        fs.writeFileSync(carPath(snap.basisCid), snap.carBytes, { mode: 0o600 });
        fs.writeFileSync(statePath(name), JSON.stringify({ basisCid: snap.basisCid, source: prov }, null, 2));
        process.stdout.write(JSON.stringify({ module: name, basisCid: snap.basisCid, carBytes: snap.carBytes.length, stats: snap.stats, source: prov }) + '\n');
      }
      return;
    }
    case 'publish': {
      for (const name of modules()) {
        const st = readJson(statePath(name));
        const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', carPath(st.basisCid)], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`kotoba-domains: ${name}: car-put failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
        const out = JSON.parse(r.stdout);
        if (out.verified !== true || out.receiptVerified !== true || !out.receiptCid) throw new Error(`kotoba-domains: ${name}: car-put returned no verified storage receipt`);
        if (!(out.roots ?? []).includes(st.basisCid)) throw new Error(`kotoba-domains: ${name}: car-put roots ${out.roots} do not include ${st.basisCid}`);
        st.publish = { at: new Date().toISOString(), receiptCid: out.receiptCid, blocks: out.blocks, verified: true, receiptVerified: true };
        fs.writeFileSync(statePath(name), JSON.stringify(st, null, 2));
        process.stdout.write(JSON.stringify({ module: name, basisCid: st.basisCid, verified: out.verified, blocks: out.blocks, receiptCid: out.receiptCid, receiptVerified: out.receiptVerified }) + '\n');
      }
      return;
    }
    case 'readback': {
      let failed = false;
      for (const name of modules()) if (!(await readback(name))) failed = true;
      if (failed) process.exitCode = 1;
      return;
    }
    case 'check': {
      const domains = flags.apex ? apexDomains(String(flags.apex), rev) : undefined;
      const errs = check(domains);
      if (flags.live) errs.push(...await checkLive(readJson(REGISTRY)));
      for (const e of errs) process.stderr.write(`kotoba-domains: ${e}\n`);
      if (errs.length) process.exit(1);
      const reg = readJson(REGISTRY) as Registry;
      process.stdout.write(`kotoba-domains: no drift (${Object.keys(reg.modules).length} persisted, ${Object.keys(reg.pending).length} pending${domains ? `, apex ${Object.keys(domains).length} modules` : ''}${flags.live ? ', live' : ''})\n`);
      return;
    }
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 16).map((x) => x.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }

  async function readback(name: string): Promise<boolean> {
    const st = readJson(statePath(name));
    const { text, prov } = readModule(String(flags.apex), name, rev);
    if (prov.sha256 !== st.source.sha256 || prov.commit !== st.source.commit) throw new Error(`kotoba-domains: ${name}: the module or commit changed since build`);
    if (flags.live && !st.publish?.receiptCid) throw new Error(`kotoba-domains: ${name}: not published (no verified storage receipt); run publish first`);
    const mod = parseModule(text);
    const observed = observedRelation(name);
    const local = verifyOntologySnapshot(new Uint8Array(fs.readFileSync(carPath(st.basisCid))), { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: st.basisCid });
    const run = async (q: string) => rows(flags.live ? await sqlLive(st.basisCid, q) : executeSql(local, q, { limits: SQL_LIMITS }));
    const { objectTypes, facts } = domainSnapshotInput(mod, prov as Provenance, observed);
    process.stdout.write(`== ${name} ${st.basisCid}\n`);
    const classes: Record<string, unknown>[] = [];
    const compare = async (ot: string, cols: string[], want: { count: number; sha256: string }) => {
      try {
        const got = tupleChecksum((await run(`SELECT ${cols.join(', ')} FROM ${ot}`)).map((r) => cols.map((c) => r[c] ?? null)));
        const match = want.count === got.count && want.sha256 === got.sha256;
        process.stdout.write(`${match ? 'ok  ' : 'DIFF'} ${ot.padEnd(22)} ${got.count} / ${want.count}\n`);
        return { objectType: ot, columns: cols.length, moduleCount: want.count, sqlCount: got.count, moduleSha256: want.sha256, sqlSha256: got.sha256, match };
      } catch (e: any) {
        process.stdout.write(`FAIL ${ot} ${e?.message ?? e}\n`);
        return { objectType: ot, columns: cols.length, moduleCount: want.count, sqlCount: null, error: String(e?.message ?? e), match: false };
      }
    };
    // one table per declared class: every declared column vs the module's own instances
    for (const ot of objectTypes.filter((o) => !o.id.startsWith('Kotoba'))) {
      const cols = Object.keys(ot.attributes);
      classes.push(await compare(ot.id, cols, tupleChecksum(moduleTuples(mod, ot.id, cols))));
    }
    // the metadata tables: every column vs the facts the module implies
    for (const ot of objectTypes.filter((o) => o.id.startsWith('Kotoba'))) {
      const cols = Object.keys(ot.attributes);
      classes.push(await compare(ot.id, cols, tupleChecksum(facts.filter((f) => f.connectorId === `kotoba-domain.${ot.id}`).map((f) => cols.map((c) => f[c] ?? null)))));
    }
    const queries: Record<string, unknown>[] = [];
    for (const q of moduleQueries(mod, observed)) {
      try {
        const r = await run(q.sql);
        const n = q.expectedN === undefined ? undefined : Number(r[0]?.n);
        const match = q.expectedRows !== undefined ? r.length === q.expectedRows : n === q.expectedN;
        queries.push({ name: q.name, sql: q.sql, rowCount: r.length, ...(n === undefined ? { expectedRows: q.expectedRows } : { n, expectedN: q.expectedN }), match, sample: r.slice(0, 6) });
        process.stdout.write(`${match ? 'ok  ' : 'DIFF'} ${String(n ?? r.length).padStart(5)}  ${q.name}\n`);
      } catch (e: any) { queries.push({ name: q.name, sql: q.sql, error: String(e?.message ?? e) }); process.stdout.write(`FAIL ${q.name} ${e?.message ?? e}\n`); }
    }
    const allMatch = classes.every((c) => c.match) && queries.every((q) => q.match === true);
    const rb = {
      schema: READBACK_SCHEMA, at: new Date().toISOString(), live: !!flags.live, url: flags.live ? `${LIVE_URL}/ontology/sql` : null,
      module: mod.name, basisCid: st.basisCid, receiptCid: st.publish?.receiptCid ?? null, source: prov, classes, queries, allMatch,
      ...(observed ? { observedCanonical: { epoch: observed.epoch, asOf: observed.asOf, datasets: SEKAI_DATASETS[name], tables: observed.tables,
        note: 'observed rows stay canonical in this sekai epoch; this snapshot holds the module facts and reference rows only and records the relation in KotobaKansoku' } } : {}),
      guards: { storageBackend: 'backblaze-b2', r2Used: false, canonicalModuleEdited: false, observationsInvented: false, piiExcluded: true, ...(observed ? { sekaiRowsCopied: false } : {}) },
    };
    if (flags.live) {
      fs.mkdirSync(DIR, { recursive: true });
      const rel = `ontology/kotoba-domains/${name}.readback.json`;
      const out = JSON.stringify(rb, null, 2) + '\n';
      fs.writeFileSync(path.join(ROOT, rel), out);
      const reg: Registry = fs.existsSync(REGISTRY) ? readJson(REGISTRY) : { schema: REGISTRY_SCHEMA, modules: {}, pending: {} };
      const meta = Object.fromEntries(classes.filter((c) => String(c.objectType).startsWith('Kotoba')).map((c) => [c.objectType, c.sqlCount as number]));
      const classTables = classes.filter((c) => !String(c.objectType).startsWith('Kotoba'));
      const counts: Record<string, number> = { instances: mod.instances.length, KotobaKurasu: meta.KotobaKurasu, KotobaZokusei: meta.KotobaZokusei, KotobaKankei: meta.KotobaKankei,
        tables: classTables.length, emptyTables: classTables.filter((c) => c.moduleCount === 0).length, ...(observed ? { KotobaKansoku: meta.KotobaKansoku } : {}) };
      reg.modules[name] = { ...prov, basisCid: st.basisCid, receiptCid: st.publish.receiptCid, counts,
        ...(observed ? { observedCanonical: { epoch: observed.epoch, asOf: observed.asOf, datasets: SEKAI_DATASETS[name], tables: observed.tables.length } } : {}),
        readback: rel, readbackSha256: sha256(out) };
      delete reg.pending[name];
      reg.modules = Object.fromEntries(Object.entries(reg.modules).sort(([a], [b]) => a.localeCompare(b)));
      fs.writeFileSync(REGISTRY, JSON.stringify(reg, null, 2) + '\n');
    }
    process.stdout.write(`${allMatch ? 'ok  ' : 'DIFF'} ${name} allMatch=${allMatch}\n`);
    return allMatch;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { process.stderr.write(`kotoba-domains: ${e?.stack ?? e}\n`); process.exit(1); });
