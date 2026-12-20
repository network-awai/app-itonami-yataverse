#!/usr/bin/env node
// Fleet filesystem ontology CLI (codex:fleet-fs-ontology-sql, Bot item 1198).
//
//   node scripts/fleet-fs.mts collect [--host mac,gad,...] [--max-depth 4] [--min-mib 100] [--large-gib 1]
//                                     [--full-every-hours 24] [--deadline-min 25] [--cas DIR]
//   node scripts/fleet-fs.mts sql "<SQL>" ["<SQL>" ...] [--host a,b] [--manifest CID] [--json] [--max-rows N]
//   node scripts/fleet-fs.mts evaluate [--json]          one row per physical disk (DiskEvaluation)
//   node scripts/fleet-fs.mts diff [--from CID] [--to CID] [--host a,b] [--top N]
//   node scripts/fleet-fs.mts status | gc [--keep N] [--days N]
//
// collect runs src/fleet-fs-probe.mts on every host (this Mac locally, the rest over SSH with the probe
// on standard input), at low CPU and I/O priority, reads metadata only, and pins the result as
// content-addressed snapshot shards plus one manifest block (local CAS, default ~/.local/share/yataverse/fleet-fs).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FleetFsStore, MANIFEST_SCHEMA, fact, buildShard, defaultCasDir, diffSizes, evaluateDisks, fleetHosts, fleetSql, folderSizes,
  hostRecords, openFleet, readTanaoroshiConsumers, shardFacts, type FleetFsHost, type HostRecords, type Manifest, type ShardRef,
} from '../src/fleet-fs.mts';
import type { ProbeOptions, ProbeResult } from '../src/fleet-fs-probe.mts';

process.removeAllListeners('warning');
const here = path.dirname(fileURLToPath(import.meta.url));
const MiB = 1024 * 1024, GiB = 1024 * MiB;

function parse(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (['json', 'help'].includes(k)) flags[k] = true;
      else flags[k] = argv[++i] ?? '';
    } else pos.push(a);
  }
  return { pos, flags };
}

const shq = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`;

function runProbe(h: FleetFsHost, js: string, opts: ProbeOptions, timeoutMs: number): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const arg = JSON.stringify(opts);
    const child = h.ssh === null
      ? spawn('taskpolicy', ['-c', 'utility', 'nice', '-n', '19', process.execPath, '--input-type=module', '-', arg], { stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=30', h.ssh,
        'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; ' +
        `if command -v ionice >/dev/null 2>&1; then exec ionice -c3 nice -n 19 node --input-type=module - ${shq(arg)}; ` +
        `elif command -v taskpolicy >/dev/null 2>&1; then exec taskpolicy -c utility nice -n 19 node --input-type=module - ${shq(arg)}; ` +
        `else exec nice -n 19 node --input-type=module - ${shq(arg)}; fi`], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', (b) => out.push(b));
    child.stderr.on('data', (b) => err.push(b));
    // A probe stuck in an uninterruptible syscall ignores SIGTERM and may never close its pipes:
    // escalate to SIGKILL, then settle without it so the host keeps its previous shard.
    let settled = false;
    const fail = (why: string) => resolve({ schema: 'yataverse.fleet-fs.probe/v1', host: h.id, platform: 'unknown', scannedAt: new Date().toISOString(), disks: [], partitions: [], blockDevices: [], mounts: [], volumes: [], errors: [why] });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 30_000).unref();
      setTimeout(() => { if (!settled) { settled = true; child.stdout.destroy(); child.stderr.destroy(); child.unref(); fail(`probe timed out after ${Math.round(timeoutMs / 60_000)} min (killed)`); } }, 60_000).unref();
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      const text = Buffer.concat(out).toString('utf8');
      try {
        const r = JSON.parse(text) as ProbeResult;
        r.host = h.id;
        resolve(r);
      } catch {
        const e = Buffer.concat(err).toString('utf8').split('\n').filter((l) => l && !/cargo\/env|ExperimentalWarning|trace-warnings/.test(l)).slice(-2).join(' ').slice(0, 300);
        resolve({ schema: 'yataverse.fleet-fs.probe/v1', host: h.id, platform: 'unknown', scannedAt: new Date().toISOString(), disks: [], partitions: [], blockDevices: [], mounts: [], volumes: [], errors: [`probe failed (exit ${code}): ${e || 'no output'}`] });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(js);
  });
}

async function pool<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } }));
  return out;
}

async function collect(flags: Record<string, string | boolean>) {
  const store = new FleetFsStore(String(flags.cas || defaultCasDir()));
  const only = flags.host ? String(flags.host).split(',') : null;
  const hosts = fleetHosts().filter((h) => !only || only.includes(h.id));
  const js = stripTypeScriptTypes(fs.readFileSync(path.join(here, '../src/fleet-fs-probe.mts'), 'utf8'));
  const deadlineMs = Number(flags['deadline-min'] ?? 25) * 60_000;
  const t0 = Date.now();
  const probes = await pool(hosts, Number(flags.parallel ?? 4), async (h) => {
    const t = Date.now();
    const r = await runProbe(h, js, {
      host: h.id, maxDepth: Number(flags['max-depth'] ?? 4), minBytes: Number(flags['min-mib'] ?? 100) * MiB, largeFileBytes: Number(flags['large-gib'] ?? 1) * GiB,
      fullEveryHours: Number(flags['full-every-hours'] ?? 24), cacheDir: '~/.cache/yataverse-fleet-fs', deadlineMs, tccDeny: h.tccDeny,
      ...(flags.mount ? { onlyMounts: String(flags.mount).split(',') } : {}),
    }, deadlineMs + 5 * 60_000);
    process.stderr.write(`fleet-fs: ${h.id}: ${r.errors.length && !r.mounts.length ? r.errors[0] : `${r.volumes.reduce((a, v) => a + v.folders.length, 0)} folders, ${r.volumes.length} volumes`} (${Math.round((Date.now() - t) / 1000)} s)\n`);
    return r;
  });

  // The previous run: growth, carried-over hosts, and fleet-wide copy and workspace evidence.
  const prevCid = store.head();
  const prev = prevCid ? store.getManifest(prevCid) : null;
  const collected = new Set(probes.filter((p) => p.mounts.length).map((p) => p.host));
  const prevSizes = prevCid ? folderSizes(store, prevCid, [...collected]) : new Map<string, number>();
  const carried: ShardRef[] = prev ? prev.shards.filter((s) => s.host !== '*' && !collected.has(s.host)) : [];
  const fleetFiles = probes.flatMap((p) => p.volumes.flatMap((v) => v.largeFiles.map((f) => ({ host: p.host, path: f.path, apparentBytes: f.apparentBytes }))));
  const fleetWorkspaces = probes.flatMap((p) => p.volumes.flatMap((v) => v.folders.filter((f) => /\/github\/(wt|workspaces)\/[^/]+\/[^/]+$/.test(f.path)).map((f) => ({ host: p.host, path: f.path }))));
  for (const s of carried) {
    if (!s.counts.LargeFile && !s.counts.Worktree) continue;
    const snap = store.loadShard(s.basisCid);
    for (const r of snap.tables.get('largefile')?.rows ?? []) fleetFiles.push({ host: String(r.host), path: String(r.path), apparentBytes: Number(r.apparentBytes) });
    for (const r of snap.tables.get('worktree')?.rows ?? []) fleetWorkspaces.push({ host: s.host, path: String(r.path) });
  }
  const ipToHost = new Map<string, string>();
  for (const h of fleetHosts()) for (const ip of h.lanIps) if (ip !== '127.0.0.1') ipToHost.set(ip, h.id);
  const tana = readTanaoroshiConsumers();
  const seenConsumer = new Set<string>();
  const consumers = tana.consumers.filter((c) => !seenConsumer.has(c.id) && (seenConsumer.add(c.id), true));

  const at = new Date().toISOString();
  const records: HostRecords[] = [];
  for (const p of probes) {
    if (!p.mounts.length) continue;
    records.push(hostRecords(p, { prevSizes, consumers: consumers.filter((c) => c.host === p.host), fleetFiles, fleetWorkspaces, ipToHost }));
  }
  const evaluations = evaluateDisks(records, at);
  const shards: ShardRef[] = [...carried];
  for (const r of records) {
    const facts = [...r.facts, ...evaluations.filter((e) => e.hostId === r.host)];
    const counts: Record<string, number> = {};
    for (const f of facts) { const ty = f.id.slice(0, f.id.indexOf(':')); counts[ty] = (counts[ty] ?? 0) + 1; }
    const parts = shardFacts(facts);
    parts.forEach((part, i) => {
      const shard = buildShard(`fleet-fs/${r.host}/${at}/${i}`, part);
      store.putCar(shard.basisCid, shard.car);
      const c: Record<string, number> = {};
      for (const f of part) { const ty = f.id.slice(0, f.id.indexOf(':')); c[ty] = (c[ty] ?? 0) + 1; }
      shards.push({ host: r.host, basisCid: shard.basisCid, facts: part.length, counts: c });
    });
    process.stderr.write(`fleet-fs: ${r.host}: pinned ${facts.length} facts in ${parts.length} shard(s) (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})\n`);
  }
  const hostsState = [...probes.map((p) => ({ host: p.host, reachable: p.mounts.length > 0, scannedAt: p.scannedAt, error: p.errors.join('; ') || null })),
    ...(prev?.hosts ?? []).filter((h) => !probes.some((p) => p.host === h.host))];
  // Hosts that did not answer still get a Host row, so "unreachable" is queryable.
  const down = hostsState.filter((h) => !h.reachable && !shards.some((s) => s.host === h.host));
  if (down.length) {
    const facts = down.map((h) => fact('Host', h.host, { hostId: h.host, reachable: false, scannedAt: h.scannedAt, folderRows: 0, error: h.error ?? 'unreachable' }));
    const shard = buildShard(`fleet-fs/unreachable/${at}`, facts);
    store.putCar(shard.basisCid, shard.car);
    shards.push({ host: '*', basisCid: shard.basisCid, facts: facts.length, counts: { Host: facts.length } });
  }
  const manifest: Manifest = { schema: MANIFEST_SCHEMA, at, prev: prevCid, hosts: hostsState, shards, evaluation: at };
  const cid = store.putManifest(manifest);
  const gc = store.gc();
  const rows: Record<string, Record<string, number>> = {};
  for (const s of manifest.shards) { rows[s.host] ??= {}; for (const [k, v] of Object.entries(s.counts)) rows[s.host][k] = (rows[s.host][k] ?? 0) + v; }
  const summary = { manifestCid: cid, at, seconds: Math.round((Date.now() - t0) / 1000), hosts: manifest.hosts, rows, gc, cas: store.dir };
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
}

function printTable(rows: Record<string, unknown>[]) {
  if (!rows.length) { process.stdout.write('(no rows)\n'); return; }
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const w = cols.map((c) => Math.min(80, Math.max(c.length, ...rows.map((r) => cell(r[c]).length))));
  const line = (xs: string[]) => xs.map((x, i) => x.slice(0, w[i]).padEnd(w[i])).join(' | ');
  process.stdout.write(line(cols) + '\n' + w.map((n) => '-'.repeat(n)).join('-+-') + '\n');
  for (const r of rows) process.stdout.write(line(cols.map((c) => cell(r[c]))) + '\n');
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = parse(rest);
  const store = new FleetFsStore(String(flags.cas || defaultCasDir()));
  switch (cmd) {
    case 'collect': return collect(flags);
    case 'sql': case 'evaluate': {
      const qs = cmd === 'evaluate'
        ? ['SELECT hostId, diskId, model, transport, capacityGiB, usedGiB, freeGiB, reclaimableGiB, protectedGiB, unknownGiB, volumes, topConsumers FROM DiskEvaluation ORDER BY hostId, capacityGiB DESC']
        : pos;
      if (!qs.length) throw new Error('usage: fleet-fs sql "<SQL>" ["<SQL>" ...]');
      const fleet = openFleet(store, (flags.manifest as string) || store.head(), { hosts: flags.host ? String(flags.host).split(',') : undefined });
      for (const q of qs) {
        const res = fleetSql(store, q, { fleet, maxRows: flags['max-rows'] ? Number(flags['max-rows']) : undefined });
        if (flags.json) process.stdout.write(JSON.stringify({ query: q, manifestCid: res.manifestCid, shards: res.shards, rowCount: res.rowCount, rows: res.rows }, null, 2) + '\n');
        else { process.stdout.write(`> ${q}\n`); printTable(res.rows); process.stdout.write(`(${res.rowCount} rows; manifest ${res.manifestCid}, ${res.shards} verified shards)\n\n`); }
      }
      return;
    }
    case 'diff': {
      const to = (flags.to as string) || store.head();
      if (!to) throw new Error('fleet-fs: no manifest yet');
      const from = (flags.from as string) || store.getManifest(to).prev;
      if (!from) throw new Error('fleet-fs: only one manifest: nothing to compare');
      const hosts = flags.host ? String(flags.host).split(',') : undefined;
      const d = diffSizes(folderSizes(store, from, hosts), folderSizes(store, to, hosts), Number(flags.top ?? 20));
      const fmt = (r: { folderId: string; prevBytes: number | null; bytes: number | null; growthBytes: number }) => ({ folderId: r.folderId, prevGiB: r.prevBytes === null ? null : +(r.prevBytes / GiB).toFixed(2), GiB: r.bytes === null ? null : +(r.bytes / GiB).toFixed(2), growthMiB: Math.round(r.growthBytes / MiB) });
      if (flags.json) process.stdout.write(JSON.stringify({ from, to, ...d }, null, 2) + '\n');
      else { process.stdout.write(`grew (from ${from} to ${to}):\n`); printTable(d.grew.map(fmt)); process.stdout.write('shrank:\n'); printTable(d.shrank.map(fmt)); }
      return;
    }
    case 'status': {
      const head = store.head();
      if (!head) { process.stdout.write('no manifest yet\n'); return; }
      const m = store.getManifest(head);
      process.stdout.write(JSON.stringify({ head, at: m.at, prev: m.prev, hosts: m.hosts, shards: m.shards.length, facts: m.shards.reduce((a, s) => a + s.facts, 0) }, null, 2) + '\n');
      return;
    }
    case 'gc': process.stdout.write(JSON.stringify(store.gc(Number(flags.keep ?? 6), Number(flags.days ?? 7))) + '\n'); return;
    default:
      process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  }
}

main().catch((e) => { process.stderr.write(`fleet-fs: ${e?.message ?? e}\n`); process.exit(1); });
