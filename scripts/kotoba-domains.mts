#!/usr/bin/env node
// network-awai-apex domain modules in Yataverse Ontology SQL (codex:kotoba-domains-sql).
//
//   node scripts/kotoba-domains.mts build --apex DIR --module NAME     read ontology/domains/NAME.kotoba at DIR's HEAD -> verified snapshot (local)
//   node scripts/kotoba-domains.mts publish --module NAME              car-put the snapshot to https://yataverse.com (B2, signed receipt verified)
//   node scripts/kotoba-domains.mts readback --module NAME --live      per-class count + sha256 vs the module, a representative join
//                                                                      -> ontology/kotoba-domains/NAME.readback.json, registry.json
//   node scripts/kotoba-domains.mts check [--apex DIR]                 offline drift; with --apex every domain module must be either
//                                                                      in the registry or listed as pending with a reason
//
// The kotoba module stays canonical and is never edited here. Storage is B2 only (never R2).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDomainSnapshot, parseModule, tupleChecksum, type KModule } from '../src/kotoba-domain-sql.mts';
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
const STORE = process.env.YATAVERSE_KOTOBA_DOMAINS_DIR ?? path.join(os.homedir(), '.local/share/yataverse/kotoba-domains');
const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha256 = (b: string | Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

export interface Registry {
  schema: string;
  /** Modules persisted to SQL: the pinned source and the snapshot. */
  modules: Record<string, { repo: string; commit: string; path: string; sha256: string; basisCid: string; counts: Record<string, number>; readback: string }>;
  /** Domain modules not (yet) in SQL, each with the reason. A module in neither list fails `check --apex`. */
  pending: Record<string, string>;
}

/** Representative queries per module: schema metadata and a join over a relation's foreign key. */
export const QUERIES: Record<string, { name: string; sql: string }[]> = {
  'keiji-tetsuzuki': [
    { name: 'classes-with-instance-counts', sql: `SELECT apiName, instances FROM KotobaKurasu ORDER BY apiName` },
    { name: 'relations', sql: `SELECT relationId, fromClass, toClass, foreignKeyColumn FROM KotobaKankei ORDER BY relationId` },
    { name: 'contact-points-with-their-organ', sql: `SELECT m.madoguchiId, m.meisho, k.meisho AS kikan, m.jotai FROM Madoguchi m JOIN Kikan k ON k.kikanId = m.kikanId ORDER BY m.madoguchiId` },
    { name: 'confirmation-states', sql: `SELECT jotai, COUNT(*) AS n FROM Kikan GROUP BY jotai ORDER BY jotai` },
  ],
};

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); if (['live'].includes(k)) flags[k] = true; else flags[k] = argv[++i] ?? ''; } else pos.push(a); }
  return { pos, flags };
}

function readModule(apexDir: string, name: string) {
  const rel = `ontology/domains/${name}.kotoba`;
  const commit = spawnSync('git', ['-C', apexDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const r = spawnSync('git', ['-C', apexDir, 'show', `${commit}:${rel}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`kotoba-domains: git show ${commit}:${rel} failed: ${r.stderr}`);
  return { text: r.stdout, prov: { repo: 'network-awai/network-awai-apex', commit, path: rel, sha256: sha256(r.stdout) } };
}

/** Per class: the instance ids and every declared column, as the module states them (for the readback). */
function moduleTuples(mod: KModule, cls: string, cols: string[]) {
  const camel = (k: string) => k.replace(/-([a-z0-9])/g, (_x, c) => c.toUpperCase());
  return mod.instances.filter((x) => x.cls === cls).map((x) => {
    const p = Object.fromEntries(Object.entries(x.props).map(([k, v]) => [camel(k), v]));
    return cols.map((c) => { const v = p[c]; return v === undefined || v === '' ? null : Array.isArray(v) ? (v.length ? v.map((y) => (typeof y === 'object' ? JSON.stringify(y) : String(y))).join(',') : null) : typeof v === 'object' && v !== null ? JSON.stringify(v) : v; });
  });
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

export function check(apexDomains?: string[]): string[] {
  const errs: string[] = [];
  if (!fs.existsSync(REGISTRY)) return ['ontology/kotoba-domains/registry.json is missing'];
  const reg = readJson(REGISTRY) as Registry;
  if (reg.schema !== REGISTRY_SCHEMA) errs.push('registry schema');
  for (const [name, m] of Object.entries(reg.modules)) {
    const rbPath = path.join(ROOT, m.readback);
    if (!fs.existsSync(rbPath)) { errs.push(`${name}: readback ${m.readback} is missing`); continue; }
    const rb = readJson(rbPath);
    if (rb.schema !== READBACK_SCHEMA || !rb.live || !rb.allMatch) errs.push(`${name}: the readback is not a live readback where every class matches`);
    if (rb.basisCid !== m.basisCid || rb.source?.sha256 !== m.sha256 || rb.source?.commit !== m.commit) errs.push(`${name}: registry and readback name different snapshots or sources`);
    if (rb.queries?.some((q: any) => q.error)) errs.push(`${name}: a representative query failed`);
    if (rb.guards?.r2Used !== false) errs.push(`${name}: storage must be B2, never R2`);
    if (name in reg.pending) errs.push(`${name} is both persisted and pending`);
  }
  if (apexDomains) for (const d of apexDomains) if (!(d in reg.modules) && !(d in reg.pending)) errs.push(`apex domain module ${d} is neither in Yataverse Ontology SQL nor listed as pending with a reason`);
  return errs;
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos[0];
  const name = String(flags.module || '');
  const carPath = (cid: string) => path.join(STORE, `${cid}.car`);
  const statePath = path.join(STORE, `${name}.json`);
  switch (cmd) {
    case 'build': {
      const { text, prov } = readModule(String(flags.apex), name);
      const snap = buildDomainSnapshot(parseModule(text), prov);
      fs.mkdirSync(STORE, { recursive: true, mode: 0o700 });
      fs.writeFileSync(carPath(snap.basisCid), snap.carBytes, { mode: 0o600 });
      fs.writeFileSync(statePath, JSON.stringify({ basisCid: snap.basisCid, source: prov }, null, 2));
      process.stdout.write(JSON.stringify({ module: name, basisCid: snap.basisCid, carBytes: snap.carBytes.length, stats: snap.stats, source: prov }, null, 2) + '\n');
      return;
    }
    case 'publish': {
      const st = readJson(statePath);
      const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', carPath(st.basisCid)], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`kotoba-domains: car-put failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
      const out = JSON.parse(r.stdout);
      process.stdout.write(JSON.stringify({ module: name, basisCid: st.basisCid, verified: out.verified, blocks: Array.isArray(out.blocks) ? out.blocks.length : out.blocks, receiptVerified: out.receiptVerified ?? null }, null, 2) + '\n');
      return;
    }
    case 'readback': {
      const st = readJson(statePath);
      const { text, prov } = readModule(String(flags.apex), name);
      if (prov.sha256 !== st.source.sha256) throw new Error('kotoba-domains: the module changed since build');
      const mod = parseModule(text);
      const local = verifyOntologySnapshot(new Uint8Array(fs.readFileSync(carPath(st.basisCid))), { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: st.basisCid });
      const run = async (q: string) => rows(flags.live ? await sqlLive(st.basisCid, q) : executeSql(local, q, { limits: SQL_LIMITS }));
      const { objectTypes } = buildDomainSnapshot(mod, prov);
      const classes: Record<string, unknown>[] = [];
      for (const ot of objectTypes.filter((o) => !o.id.startsWith('Kotoba'))) {
        const cols = Object.keys(ot.attributes);
        const want = tupleChecksum(moduleTuples(mod, ot.id, cols));
        const got = tupleChecksum((await run(`SELECT ${cols.join(', ')} FROM ${ot.id}`)).map((r) => cols.map((c) => r[c] ?? null)));
        classes.push({ objectType: ot.id, moduleCount: want.count, sqlCount: got.count, moduleSha256: want.sha256, sqlSha256: got.sha256, match: want.count === got.count && want.sha256 === got.sha256 });
        process.stdout.write(`${want.sha256 === got.sha256 ? 'ok  ' : 'DIFF'} ${ot.id.padEnd(14)} ${got.count} / ${want.count}\n`);
      }
      const metaCounts: Record<string, number> = {};
      for (const [t, n] of [['KotobaKurasu', mod.classes.length], ['KotobaZokusei', mod.properties.length], ['KotobaKankei', mod.relations.length]] as const) {
        const got = Number((await run(`SELECT COUNT(*) AS n FROM ${t}`))[0]?.n);
        metaCounts[t] = got;
        classes.push({ objectType: t, moduleCount: n, sqlCount: got, match: got === n });
      }
      const queries: Record<string, unknown>[] = [];
      for (const q of QUERIES[name] ?? []) {
        try { const r = await run(q.sql); queries.push({ name: q.name, sql: q.sql, rowCount: r.length, sample: r.slice(0, 6) }); process.stdout.write(`ok   ${String(r.length).padStart(4)} rows  ${q.name}\n`); }
        catch (e: any) { queries.push({ name: q.name, sql: q.sql, error: String(e?.message ?? e) }); process.stdout.write(`FAIL ${q.name}\n`); }
      }
      const allMatch = classes.every((c) => c.match);
      const rb = { schema: READBACK_SCHEMA, at: new Date().toISOString(), live: !!flags.live, url: flags.live ? `${LIVE_URL}/ontology/sql` : null, module: mod.name, basisCid: st.basisCid, source: prov, classes, queries, allMatch,
        guards: { storageBackend: 'backblaze-b2', r2Used: false, canonicalModuleEdited: false, observationsInvented: false, piiExcluded: true } };
      if (flags.live) {
        fs.mkdirSync(DIR, { recursive: true });
        const rel = `ontology/kotoba-domains/${name}.readback.json`;
        fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(rb, null, 2) + '\n');
        const reg: Registry = fs.existsSync(REGISTRY) ? readJson(REGISTRY) : { schema: REGISTRY_SCHEMA, modules: {}, pending: {} };
        const counts: Record<string, number> = { instances: mod.instances.length, ...metaCounts };
        reg.modules[name] = { ...prov, basisCid: st.basisCid, counts, readback: rel };
        delete reg.pending[name];
        fs.writeFileSync(REGISTRY, JSON.stringify(reg, null, 2) + '\n');
      } else process.stdout.write(JSON.stringify({ allMatch }) + '\n');
      if (!allMatch || queries.some((q) => q.error)) process.exitCode = 1;
      return;
    }
    case 'check': {
      let domains: string[] | undefined;
      if (flags.apex) domains = fs.readdirSync(path.join(String(flags.apex), 'ontology/domains')).filter((f) => f.endsWith('.kotoba')).map((f) => f.replace(/\.kotoba$/, '')).sort();
      const errs = check(domains);
      for (const e of errs) process.stderr.write(`kotoba-domains: ${e}\n`);
      if (errs.length) process.exit(1);
      process.stdout.write('kotoba-domains: no drift\n');
      return;
    }
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((x) => x.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { process.stderr.write(`kotoba-domains: ${e?.stack ?? e}\n`); process.exit(1); });
