#!/usr/bin/env node
// AWAI-5112 Track C: build, publish (Backblaze B2 only, signed storage receipt verified),
// live-readback, and drift-check all 12 extension shards of jinbutsu-chishiki Wave 3.
//
//   node scripts/jinbutsu-wave3-shards.mts build --apex DIR --commit REV
//   node scripts/jinbutsu-wave3-shards.mts publish
//   node scripts/jinbutsu-wave3-shards.mts readback --apex DIR --commit REV --live
//   node scripts/jinbutsu-wave3-shards.mts check [--live]
//
// Extension shards declare only (instance ...) forms and inherit schema from the primary
// ontology/domains/jinbutsu-chishiki.kotoba module at the same pinned apex commit.
// Storage is Backblaze B2 only (r2Used=false, zero secrets, proposalOnly=true).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDomainSnapshot,
  domainSnapshotInput,
  parseModule,
  tupleChecksum,
  type KModule,
  type Provenance,
} from '../src/kotoba-domain-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import type { Registry } from './kotoba-domains.mts';

process.removeAllListeners('warning');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DOMAIN_DIR = path.join(ROOT, 'ontology/kotoba-domains');
export const REGISTRY_PATH = path.join(DOMAIN_DIR, 'registry.json');
export const SHARDS_MANIFEST_PATH = path.join(DOMAIN_DIR, 'jinbutsu-chishiki-wave3-shards.json');
export const SHARDED_READBACK_SCHEMA = 'yataverse.kotoba-domains.sharded-readback/v1';
const PRIMARY_REL = 'ontology/domains/jinbutsu-chishiki.kotoba';
const UPSTREAM_MANIFEST_REL = 'ontology/domains/jinbutsu-chishiki/manifest.json';
const LIVE_URL = 'https://yataverse.com';
const STORE = process.env.YATAVERSE_KOTOBA_DOMAINS_DIR ?? path.join(os.homedir(), '.local/share/yataverse/kotoba-domains');
const EXPECTED_EXTENSION_SHARDS = 12;
const FORBIDDEN_PROP_RE = /rank|ranking|score|pct|percent|psych|mbti|bigfive|\biq\b/i;
const SANITIZED_IDS = Object.freeze([
  'shisan-wd-q149067-q149067-5a1d57e3',
  'shisan-wd-q21995579-q21995579-f240cc',
] as const);

const EXPECTED_CLASS_ORDER = Object.freeze([
  'JinbutsuBunya',
  'Jinbutsu',
  'Soshiki',
  'ShozokuKankei',
  'EikyoFactoid',
  'JinbutsuShutten',
  'KenkyuKonkyo',
  'KouhyouShisanFactoid',
  'JinbutsuJireki',
] as const);

const sha256 = (b: string | Uint8Array): string => crypto.createHash('sha256').update(b).digest('hex');
const readJson = (p: string): any => JSON.parse(fs.readFileSync(p, 'utf8'));
const norm = (v: unknown): unknown =>
  v === undefined || v === ''
    ? null
    : Array.isArray(v)
      ? v.length
        ? v.map((y) => (typeof y === 'object' ? JSON.stringify(y) : String(y))).join(',')
        : null
      : typeof v === 'object' && v !== null
        ? JSON.stringify(v)
        : v;
const camel = (k: string): string => k.replace(/-([a-z0-9])/g, (_x, c: string) => c.toUpperCase());

function shardIdFromPath(relPath: string): string {
  const m = /\/(shard-\d+)\.kotoba$/.exec(relPath);
  if (!m) throw new Error(`jinbutsu-wave3-shards: cannot extract shardId from ${relPath}`);
  return m[1]!;
}

const carPath = (cid: string): string => path.join(STORE, `${cid}.car`);
const statePath = (shardId: string): string => path.join(STORE, `jinbutsu-chishiki-${shardId}.json`);

function parseArgs(argv: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (k === 'live') flags[k] = true;
      else flags[k] = argv[++i] ?? '';
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function gitShow(apexDir: string, commit: string, relPath: string): { buf: Buffer; text: string } {
  const r = spawnSync('git', ['-C', apexDir, 'show', `${commit}:${relPath}`], { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    throw new Error(`jinbutsu-wave3-shards: git show ${commit}:${relPath} failed: ${r.stderr.toString('utf8')}`);
  }
  const buf = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(r.stdout);
  return { buf, text: buf.toString('utf8') };
}

function resolveCommit(apexDir: string, rev: string): string {
  const r = spawnSync('git', ['-C', apexDir, 'rev-parse', '--verify', `${rev}^{commit}`], { encoding: 'utf8' });
  const commit = r.stdout.trim();
  if (r.status !== 0 || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`jinbutsu-wave3-shards: ${apexDir} has no commit ${rev}`);
  }
  return commit;
}

function moduleTuples(mod: KModule, cls: string, cols: string[]): unknown[][] {
  return mod.instances
    .filter((x) => x.cls === cls)
    .map((x) => {
      const p = Object.fromEntries(Object.entries(x.props).map(([k, v]) => [camel(k), v]));
      return cols.map((c) => norm(p[c]));
    });
}

function rowsOf(res: any): Record<string, unknown>[] {
  if (Array.isArray(res?.rows) && res.rows.length && Array.isArray(res.rows[0]) && Array.isArray(res.columns)) {
    const cols = res.columns.map((c: any) => (typeof c === 'string' ? c : c.name));
    return res.rows.map((r: unknown[]) => Object.fromEntries(cols.map((c: string, i: number) => [c, r[i]])));
  }
  return res?.rows ?? res?.result?.rows ?? [];
}

async function sqlLive(cid: string, query: string): Promise<any> {
  const res = await fetch(new URL('/ontology/sql', LIVE_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cid, query }),
    signal: AbortSignal.timeout(90_000),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) throw new Error(`jinbutsu-wave3-shards: live SQL HTTP ${res.status} ${JSON.stringify(body?.error ?? '')}`);
  return body;
}

function loadUpstreamManifest(apexDir: string, commit: string) {
  const { text: manifestText } = gitShow(apexDir, commit, UPSTREAM_MANIFEST_REL);
  const manifest = JSON.parse(manifestText) as {
    schema: string;
    scope: string;
    asOf: string;
    collectedAt: string;
    primary: { path: string; bytes: number; sha256: string; cid: string; lines: number; instances: number; classCounts: Record<string, number> };
    shards: Array<{ path: string; module: string; lines: number; bytes: number; sha256: string; cid: string; instances: number; classCounts: Record<string, number> }>;
    totals: Record<string, number>;
    wikidataP2218Denominator: number | null;
    wikidataP2218Covered: number;
    wikidataP2218CoveragePct: number | null;
    sanitizedDates: unknown;
  };
  if (manifest.shards.length !== EXPECTED_EXTENSION_SHARDS) {
    throw new Error(`jinbutsu-wave3-shards: expected ${EXPECTED_EXTENSION_SHARDS} extension shards, got ${manifest.shards.length}`);
  }
  const primaryFile = gitShow(apexDir, commit, PRIMARY_REL);
  if (primaryFile.buf.length !== manifest.primary.bytes || sha256(primaryFile.buf) !== manifest.primary.sha256) {
    throw new Error(`jinbutsu-wave3-shards: primary mismatch vs manifest.json`);
  }
  const primaryMod = parseModule(primaryFile.text);
  return { manifest, primaryFile, primaryMod };
}

function buildInheritedShardModule(primaryMod: KModule, shardText: string): KModule {
  const raw = parseModule(shardText);
  return {
    ...raw,
    classes: primaryMod.classes,
    properties: primaryMod.properties,
    relations: primaryMod.relations,
  };
}

export interface ShardedTableResult {
  objectType: string;
  columns: number;
  moduleCount: number;
  sqlCount: number | null;
  moduleSha256: string;
  sqlSha256?: string;
  error?: string;
  match: boolean;
}

export interface ExtensionShardEntry {
  shardId: string;
  module: string;
  path: string;
  lines: number;
  bytes: number;
  sha256: string;
  kotobaCid: string;
  basisCid: string;
  receiptCid: string;
  carBytes: number;
  packedRdfBytes: number;
  blocks: number;
  verified: boolean;
  receiptVerified: boolean;
  instances: number;
  classes: ShardedTableResult[];
  classCounts: Record<string, number>;
  wealthBands: Record<string, number>;
  jirekiSample: Record<string, unknown>[];
  anomalous0018Or0024Count: number;
  anomalousSub1000ShisanCount: number;
  anomalousSub1000JirekiCount: number;
  forbiddenPropertyCount: number;
  allMatch: boolean;
}

export interface ShardedWave3Manifest {
  schema: string;
  scope: string;
  asOf: string;
  collectedAt: string;
  at: string;
  live: boolean;
  url: string;
  source: {
    repo: string;
    commit: string;
    primaryPath: string;
    primarySha256: string;
    manifestPath: string;
  };
  primary: {
    module: string;
    path: string;
    lines: number;
    bytes: number;
    sha256: string;
    kotobaCid: string;
    basisCid: string;
    receiptCid: string;
    carBytes: number;
    readback: string;
    readbackSha256: string;
    instances: number;
    classCounts: Record<string, number>;
    wealthBands: Record<string, number>;
    jirekiSample: Record<string, unknown>[];
    anomalous0018Or0024Count: number;
    anomalousSub1000ShisanCount: number;
    anomalousSub1000JirekiCount: number;
    forbiddenPropertyCount: number;
    allMatch: boolean;
  };
  shards: ExtensionShardEntry[];
  aggregate: {
    shardCount: number;
    extensionShardCount: number;
    totalInstances: number;
    extensionInstances: number;
    totalCarBytes: number;
    classTotals: Record<string, number>;
    wealthBands: Record<string, number>;
    distinctWealthPeopleCount: number;
    multiPointWealthHoldersCount: number;
    multiRowWealthHoldersCount: number;
    wikidataP2218Denominator: number | null;
    wikidataP2218Covered: number;
    wikidataP2218CoveragePct: number | null;
    anomalous0018Or0024Count: number;
    anomalousSub1000ShisanCount: number;
    anomalousSub1000JirekiCount: number;
    forbiddenPropertyCount: number;
    sanitizedDateVerifications: Array<{
      shisanId: string;
      shardId: string;
      asOfDate: string | null;
      datePrecision: string | null;
    }>;
  };
  guards: {
    storageBackend: string;
    r2Used: boolean;
    canonicalModuleEdited: boolean;
    observationsInvented: boolean;
    piiExcluded: boolean;
    fullTextBytesHeld: number;
    secretBytesHeld: number;
    proposalOnly: boolean;
    grantsAuthority: boolean;
    dataEqualsAuthority: boolean;
    rankingDisabled: boolean;
    influencePercentageDisabled: boolean;
    psychographicScoringDisabled: boolean;
  };
  allMatch: boolean;
}

function addCountMap(dst: Record<string, number>, src: Record<string, number>): void {
  for (const [k, v] of Object.entries(src)) dst[k] = (dst[k] ?? 0) + v;
}

function sortKeys(map: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
}

function checkForbiddenProps(rows: Record<string, unknown>[]): string[] {
  const bad: string[] = [];
  for (const r of rows) {
    const col = String(r.column ?? '');
    const pid = String(r.propertyId ?? '');
    const local = pid.slice(pid.lastIndexOf('/') + 1);
    if (FORBIDDEN_PROP_RE.test(col) || FORBIDDEN_PROP_RE.test(local)) bad.push(`${pid}(${col})`);
  }
  return bad;
}

export function checkWave3Shards(opts: {
  manifest?: ShardedWave3Manifest;
  registry?: Registry;
  readbackText?: string | null;
} = {}): string[] {
  const errs: string[] = [];
  if (!opts.manifest && !fs.existsSync(SHARDS_MANIFEST_PATH)) {
    return ['ontology/kotoba-domains/jinbutsu-chishiki-wave3-shards.json is missing'];
  }
  const m = opts.manifest ?? (readJson(SHARDS_MANIFEST_PATH) as ShardedWave3Manifest);
  const reg = opts.registry ?? (readJson(REGISTRY_PATH) as Registry);
  const pr = reg.modules['jinbutsu-chishiki'];
  if (!pr) return ['registry.json has no jinbutsu-chishiki entry'];

  if (m.schema !== SHARDED_READBACK_SCHEMA) errs.push(`unexpected schema ${m.schema}`);
  if (!m.live || !m.allMatch) errs.push('manifest is not a live allMatch=true readback');
  if (m.source?.commit !== pr.commit || m.source?.primarySha256 !== pr.sha256) {
    errs.push('manifest source commit/sha256 differs from registry.json');
  }
  if (
    m.primary?.basisCid !== pr.basisCid ||
    m.primary?.receiptCid !== pr.receiptCid ||
    m.primary?.sha256 !== pr.sha256 ||
    m.primary?.readbackSha256 !== pr.readbackSha256
  ) {
    errs.push('manifest primary pin differs from registry.json');
  }
  const rbText = opts.readbackText !== undefined
    ? opts.readbackText
    : fs.existsSync(path.join(ROOT, pr.readback))
      ? fs.readFileSync(path.join(ROOT, pr.readback), 'utf8')
      : null;
  if (rbText === null) errs.push(`primary readback ${pr.readback} is missing`);
  else if (sha256(rbText) !== m.primary?.readbackSha256) errs.push('primary readback sha256 mismatch');

  if (!Array.isArray(m.shards) || m.shards.length !== EXPECTED_EXTENSION_SHARDS) {
    errs.push(`expected ${EXPECTED_EXTENSION_SHARDS} extension shards, got ${m.shards?.length}`);
    return errs;
  }

  const classSums: Record<string, number> = {};
  const bandSums: Record<string, number> = {};
  addCountMap(classSums, m.primary.classCounts ?? {});
  addCountMap(bandSums, m.primary.wealthBands ?? {});
  let carSum = m.primary.carBytes ?? 0;
  let extInstances = 0;

  const seenIds = new Set<string>();
  for (let i = 0; i < EXPECTED_EXTENSION_SHARDS; i++) {
    const expectedId = `shard-${String(i + 1).padStart(2, '0')}`;
    const s = m.shards[i]!;
    if (s.shardId !== expectedId) errs.push(`shard index ${i} expected ${expectedId}, got ${s.shardId}`);
    if (seenIds.has(s.shardId)) errs.push(`duplicate shardId ${s.shardId}`);
    seenIds.add(s.shardId);
    if (!s.basisCid || !s.basisCid.startsWith('bafy')) errs.push(`${s.shardId}: invalid basisCid`);
    if (!s.receiptCid || !s.receiptCid.startsWith('bafy')) errs.push(`${s.shardId}: missing verified receiptCid`);
    if (!s.verified || !s.receiptVerified) errs.push(`${s.shardId}: publish receipt flags not verified`);
    if (!s.allMatch) errs.push(`${s.shardId}: allMatch is false`);
    if (s.classes.length !== 13 || s.classes.some((c) => !c.match)) errs.push(`${s.shardId}: expected 13 matching tables`);
    if (s.anomalous0018Or0024Count !== 0 || s.anomalousSub1000ShisanCount !== 0 || s.anomalousSub1000JirekiCount !== 0) {
      errs.push(`${s.shardId}: anomalous date residual detected`);
    }
    if (s.forbiddenPropertyCount !== 0) errs.push(`${s.shardId}: forbidden property detected`);
    addCountMap(classSums, s.classCounts ?? {});
    addCountMap(bandSums, s.wealthBands ?? {});
    carSum += s.carBytes;
    extInstances += s.instances;
  }

  if (m.aggregate.shardCount !== 1 + EXPECTED_EXTENSION_SHARDS) errs.push('aggregate.shardCount mismatch');
  if (m.aggregate.extensionShardCount !== EXPECTED_EXTENSION_SHARDS) errs.push('aggregate.extensionShardCount mismatch');
  if (m.aggregate.extensionInstances !== extInstances) errs.push('aggregate.extensionInstances mismatch');
  if (m.aggregate.totalInstances !== m.primary.instances + extInstances) errs.push('aggregate.totalInstances mismatch');
  if (m.aggregate.totalCarBytes !== carSum) errs.push('aggregate.totalCarBytes mismatch');

  for (const cls of EXPECTED_CLASS_ORDER) {
    if ((m.aggregate.classTotals[cls] ?? -1) !== (classSums[cls] ?? 0)) {
      errs.push(`classTotals.${cls}=${m.aggregate.classTotals[cls]} != sum ${classSums[cls] ?? 0}`);
    }
  }
  const aggBandTotal = Object.values(m.aggregate.wealthBands).reduce((a, b) => a + b, 0);
  if (aggBandTotal !== (m.aggregate.classTotals.KouhyouShisanFactoid ?? -1)) {
    errs.push(`wealthBands sum ${aggBandTotal} != KouhyouShisanFactoid ${m.aggregate.classTotals.KouhyouShisanFactoid}`);
  }
  for (const [k, v] of Object.entries(bandSums)) {
    if (m.aggregate.wealthBands[k] !== v) errs.push(`wealthBands.${k}=${m.aggregate.wealthBands[k]} != sum ${v}`);
  }
  if (m.aggregate.anomalous0018Or0024Count !== 0 || m.aggregate.anomalousSub1000ShisanCount !== 0 || m.aggregate.anomalousSub1000JirekiCount !== 0) {
    errs.push('aggregate anomalous date count must be 0');
  }
  if (m.aggregate.forbiddenPropertyCount !== 0) errs.push('aggregate forbiddenPropertyCount must be 0');
  if (m.aggregate.sanitizedDateVerifications.length !== SANITIZED_IDS.length) {
    errs.push(`expected ${SANITIZED_IDS.length} sanitizedDateVerifications`);
  }
  for (const sv of m.aggregate.sanitizedDateVerifications) {
    if (sv.asOfDate !== 'unknown' || sv.datePrecision !== 'unknown') {
      errs.push(`sanitized row ${sv.shisanId} is not unknown/unknown`);
    }
  }

  const g = m.guards;
  if (
    g.storageBackend !== 'backblaze-b2' ||
    g.r2Used !== false ||
    g.canonicalModuleEdited !== false ||
    g.observationsInvented !== false ||
    g.piiExcluded !== true ||
    g.fullTextBytesHeld !== 0 ||
    g.secretBytesHeld !== 0 ||
    g.proposalOnly !== true ||
    g.grantsAuthority !== false ||
    g.dataEqualsAuthority !== false ||
    g.rankingDisabled !== true ||
    g.influencePercentageDisabled !== true ||
    g.psychographicScoringDisabled !== true
  ) {
    errs.push('guards contract violated');
  }

  return errs;
}

async function auditSnapshotExtras(cid: string) {
  const wbRows = rowsOf(
    await sqlLive(cid, 'SELECT wealthBand, COUNT(*) AS n FROM KouhyouShisanFactoid GROUP BY wealthBand ORDER BY wealthBand'),
  );
  const wealthBands: Record<string, number> = {};
  for (const r of wbRows) wealthBands[String(r.wealthBand ?? 'null')] = Number(r.n ?? 0);

  const shisanRows = rowsOf(
    await sqlLive(cid, 'SELECT shisanId, jinbutsuId, asOfDate, datePrecision, wealthBand FROM KouhyouShisanFactoid'),
  );
  const anom0018Or0024 = Number(
    rowsOf(await sqlLive(cid, "SELECT COUNT(*) AS n FROM KouhyouShisanFactoid WHERE asOfDate LIKE '0018%' OR asOfDate LIKE '0024%'"))[0]?.n ?? -1,
  );
  const anomSub1000Shisan = Number(
    rowsOf(await sqlLive(cid, "SELECT COUNT(*) AS n FROM KouhyouShisanFactoid WHERE asOfDate LIKE '0%'"))[0]?.n ?? -1,
  );
  const anomSub1000Jireki = Number(
    rowsOf(await sqlLive(cid, "SELECT COUNT(*) AS n FROM JinbutsuJireki WHERE validAt LIKE '0%'"))[0]?.n ?? -1,
  );
  const jirekiSample = rowsOf(
    await sqlLive(cid, 'SELECT jirekiId, jinbutsuId, eventKind, validAt FROM JinbutsuJireki ORDER BY validAt LIMIT 5'),
  );
  const propRows = rowsOf(await sqlLive(cid, 'SELECT propertyId, column FROM KotobaZokusei'));
  const forbiddenProps = checkForbiddenProps(propRows);

  return {
    wealthBands: sortKeys(wealthBands),
    shisanRows,
    jirekiSample,
    anomalous0018Or0024Count: anom0018Or0024,
    anomalousSub1000ShisanCount: anomSub1000Shisan,
    anomalousSub1000JirekiCount: anomSub1000Jireki,
    forbiddenProps,
  };
}

async function cmdBuild(apexDir: string, rev: string) {
  const commit = resolveCommit(apexDir, rev);
  const { manifest, primaryMod } = loadUpstreamManifest(apexDir, commit);
  fs.mkdirSync(STORE, { recursive: true, mode: 0o700 });
  for (const s of manifest.shards) {
    const shardId = shardIdFromPath(s.path);
    const { buf, text } = gitShow(apexDir, commit, s.path);
    const actualSha = sha256(buf);
    if (buf.length !== s.bytes || actualSha !== s.sha256) {
      throw new Error(`jinbutsu-wave3-shards: ${s.path} mismatch vs manifest.json (got ${buf.length} ${actualSha})`);
    }
    const prov: Provenance = {
      repo: 'network-awai/network-awai-apex',
      commit,
      path: s.path,
      sha256: actualSha,
    };
    const shardMod = buildInheritedShardModule(primaryMod, text);
    const snap = buildDomainSnapshot(shardMod, prov);
    fs.writeFileSync(carPath(snap.basisCid), snap.carBytes, { mode: 0o600 });
    const state = {
      shardId,
      module: s.module,
      path: s.path,
      lines: s.lines,
      bytes: s.bytes,
      sha256: actualSha,
      kotobaCid: s.cid,
      basisCid: snap.basisCid,
      carBytes: snap.carBytes.length,
      packedRdfBytes: snap.packedRdf?.size ?? 0,
      stats: snap.stats,
      source: prov,
    };
    fs.writeFileSync(statePath(shardId), JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
    process.stdout.write(
      JSON.stringify({
        shardId,
        basisCid: snap.basisCid,
        carBytes: snap.carBytes.length,
        packedRdfBytes: snap.packedRdf?.size ?? 0,
        instances: shardMod.instances.length,
        stats: snap.stats,
      }) + '\n',
    );
  }
}

async function cmdPublish() {
  for (let i = 1; i <= EXPECTED_EXTENSION_SHARDS; i++) {
    const shardId = `shard-${String(i).padStart(2, '0')}`;
    const st = readJson(statePath(shardId));
    const cPath = carPath(st.basisCid);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', cPath], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (r.status !== 0) {
      throw new Error(`jinbutsu-wave3-shards: ${shardId}: car-put failed: ${(r.stderr || r.stdout).trim().slice(0, 500)}`);
    }
    const out = JSON.parse(r.stdout);
    if (out.verified !== true || out.receiptVerified !== true || !out.receiptCid) {
      throw new Error(`jinbutsu-wave3-shards: ${shardId}: car-put returned no verified storage receipt`);
    }
    if (!(out.roots ?? []).includes(st.basisCid)) {
      throw new Error(`jinbutsu-wave3-shards: ${shardId}: car-put roots ${out.roots} do not include ${st.basisCid}`);
    }
    st.publish = {
      at: new Date().toISOString(),
      receiptCid: out.receiptCid,
      blocks: out.blocks,
      verified: true,
      receiptVerified: true,
    };
    fs.writeFileSync(statePath(shardId), JSON.stringify(st, null, 2) + '\n', { mode: 0o600 });
    process.stdout.write(
      JSON.stringify({
        shardId,
        basisCid: st.basisCid,
        receiptCid: out.receiptCid,
        blocks: out.blocks,
        verified: out.verified,
        receiptVerified: out.receiptVerified,
      }) + '\n',
    );
  }
}

async function cmdReadback(apexDir: string, rev: string, live: boolean) {
  if (!live) throw new Error('jinbutsu-wave3-shards: readback requires --live');
  const commit = resolveCommit(apexDir, rev);
  const reg = readJson(REGISTRY_PATH) as Registry;
  const pr = reg.modules['jinbutsu-chishiki'];
  if (!pr || pr.commit !== commit) {
    throw new Error(`jinbutsu-wave3-shards: registry.json jinbutsu-chishiki is not pinned to ${commit}`);
  }
  const primaryRbText = fs.readFileSync(path.join(ROOT, pr.readback), 'utf8');
  const primaryRb = JSON.parse(primaryRbText);
  if (!primaryRb.live || !primaryRb.allMatch || sha256(primaryRbText) !== pr.readbackSha256) {
    throw new Error('jinbutsu-wave3-shards: primary readback is not valid/live/matching');
  }

  const { manifest, primaryMod } = loadUpstreamManifest(apexDir, commit);
  const primaryCarBytes = fs.statSync(carPath(pr.basisCid)).size;
  const primaryClassCounts: Record<string, number> = {};
  for (const c of primaryRb.classes as Array<{ objectType: string; sqlCount: number }>) {
    if (!c.objectType.startsWith('Kotoba')) primaryClassCounts[c.objectType] = c.sqlCount;
  }

  process.stdout.write(`== primary ${pr.basisCid}\n`);
  const primaryExtras = await auditSnapshotExtras(pr.basisCid);
  if (primaryExtras.forbiddenProps.length) {
    throw new Error(`primary forbidden properties: ${primaryExtras.forbiddenProps.join(', ')}`);
  }

  const allShisan: Array<{ shardId: string; row: Record<string, unknown> }> = [];
  for (const row of primaryExtras.shisanRows) allShisan.push({ shardId: 'primary', row });

  const shardEntries: ExtensionShardEntry[] = [];
  for (const s of manifest.shards) {
    const shardId = shardIdFromPath(s.path);
    const st = readJson(statePath(shardId));
    if (st.source?.commit !== commit || st.sha256 !== s.sha256) {
      throw new Error(`jinbutsu-wave3-shards: ${shardId}: state commit/sha256 mismatch`);
    }
    if (!st.publish?.receiptCid || !st.publish?.verified || !st.publish?.receiptVerified) {
      throw new Error(`jinbutsu-wave3-shards: ${shardId}: not published with verified receipt`);
    }
    const { text: shardText } = gitShow(apexDir, commit, s.path);
    const shardMod = buildInheritedShardModule(primaryMod, shardText);
    const prov: Provenance = st.source;
    const { objectTypes, facts } = domainSnapshotInput(shardMod, prov);
    // Verify local CAR matches basisCid before live SQL readback.
    verifyOntologySnapshot(new Uint8Array(fs.readFileSync(carPath(st.basisCid))), {
      limits: WORKER_SNAPSHOT_LIMITS,
      expectedBasisCid: st.basisCid,
    });

    process.stdout.write(`== ${shardId} ${st.basisCid}\n`);
    const classes: ShardedTableResult[] = [];
    const classCounts: Record<string, number> = {};
    const compare = async (ot: string, cols: string[], want: { count: number; sha256: string }): Promise<ShardedTableResult> => {
      try {
        const res = rowsOf(await sqlLive(st.basisCid, `SELECT ${cols.join(', ')} FROM ${ot}`));
        const got = tupleChecksum(res.map((r) => cols.map((c) => r[c] ?? null)));
        const match = want.count === got.count && want.sha256 === got.sha256;
        process.stdout.write(`${match ? 'ok  ' : 'DIFF'} ${ot.padEnd(22)} ${got.count} / ${want.count}\n`);
        return { objectType: ot, columns: cols.length, moduleCount: want.count, sqlCount: got.count, moduleSha256: want.sha256, sqlSha256: got.sha256, match };
      } catch (e: any) {
        process.stdout.write(`FAIL ${ot} ${e?.message ?? e}\n`);
        return { objectType: ot, columns: cols.length, moduleCount: want.count, sqlCount: null, moduleSha256: want.sha256, error: String(e?.message ?? e), match: false };
      }
    };

    for (const ot of objectTypes.filter((o) => !o.id.startsWith('Kotoba'))) {
      const cols = Object.keys(ot.attributes);
      const r = await compare(ot.id, cols, tupleChecksum(moduleTuples(shardMod, ot.id, cols)));
      classes.push(r);
      classCounts[ot.id] = r.sqlCount ?? -1;
    }
    for (const ot of objectTypes.filter((o) => o.id.startsWith('Kotoba'))) {
      const cols = Object.keys(ot.attributes);
      const r = await compare(
        ot.id,
        cols,
        tupleChecksum(facts.filter((f) => f.connectorId === `kotoba-domain.${ot.id}`).map((f) => cols.map((c) => f[c] ?? null))),
      );
      classes.push(r);
    }

    const extras = await auditSnapshotExtras(st.basisCid);
    for (const row of extras.shisanRows) allShisan.push({ shardId, row });
    const allMatch =
      classes.every((c) => c.match) &&
      extras.anomalous0018Or0024Count === 0 &&
      extras.anomalousSub1000ShisanCount === 0 &&
      extras.anomalousSub1000JirekiCount === 0 &&
      extras.forbiddenProps.length === 0;
    process.stdout.write(`${allMatch ? 'ok  ' : 'DIFF'} ${shardId} allMatch=${allMatch} shisan=${extras.shisanRows.length} anom0=${extras.anomalousSub1000ShisanCount}/${extras.anomalousSub1000JirekiCount} forbidden=${extras.forbiddenProps.length}\n`);

    shardEntries.push({
      shardId,
      module: s.module,
      path: s.path,
      lines: s.lines,
      bytes: s.bytes,
      sha256: s.sha256,
      kotobaCid: s.cid,
      basisCid: st.basisCid,
      receiptCid: st.publish.receiptCid,
      carBytes: st.carBytes,
      packedRdfBytes: st.packedRdfBytes ?? 0,
      blocks: st.publish.blocks,
      verified: true,
      receiptVerified: true,
      instances: shardMod.instances.length,
      classes,
      classCounts,
      wealthBands: extras.wealthBands,
      jirekiSample: extras.jirekiSample,
      anomalous0018Or0024Count: extras.anomalous0018Or0024Count,
      anomalousSub1000ShisanCount: extras.anomalousSub1000ShisanCount,
      anomalousSub1000JirekiCount: extras.anomalousSub1000JirekiCount,
      forbiddenPropertyCount: extras.forbiddenProps.length,
      allMatch,
    });
  }

  const classTotals: Record<string, number> = {};
  const wealthBands: Record<string, number> = {};
  addCountMap(classTotals, primaryClassCounts);
  addCountMap(wealthBands, primaryExtras.wealthBands);
  for (const s of shardEntries) {
    addCountMap(classTotals, s.classCounts);
    addCountMap(wealthBands, s.wealthBands);
  }

  const datesByPerson = new Map<string, Set<string>>();
  const rowsByPerson = new Map<string, number>();
  const sanitizedDateVerifications: Array<{ shisanId: string; shardId: string; asOfDate: string | null; datePrecision: string | null }> = [];
  for (const { shardId, row } of allShisan) {
    const pid = String(row.jinbutsuId ?? '');
    const shisanId = String(row.shisanId ?? '');
    const asOfDate = row.asOfDate === null || row.asOfDate === undefined ? null : String(row.asOfDate);
    const datePrecision = row.datePrecision === null || row.datePrecision === undefined ? null : String(row.datePrecision);
    rowsByPerson.set(pid, (rowsByPerson.get(pid) ?? 0) + 1);
    if (asOfDate && asOfDate !== 'unknown') {
      const set = datesByPerson.get(pid) ?? new Set<string>();
      set.add(asOfDate);
      datesByPerson.set(pid, set);
    }
    if ((SANITIZED_IDS as readonly string[]).includes(shisanId)) {
      sanitizedDateVerifications.push({ shisanId, shardId, asOfDate, datePrecision });
    }
  }
  sanitizedDateVerifications.sort((a, b) => a.shisanId.localeCompare(b.shisanId));

  const multiPointWealthHoldersCount = [...datesByPerson.values()].filter((d) => d.size >= 2).length;
  const multiRowWealthHoldersCount = [...rowsByPerson.values()].filter((n) => n >= 2).length;
  const extensionInstances = shardEntries.reduce((a, s) => a + s.instances, 0);
  const totalCarBytes = primaryCarBytes + shardEntries.reduce((a, s) => a + s.carBytes, 0);
  const anomalous0018Or0024Count = primaryExtras.anomalous0018Or0024Count + shardEntries.reduce((a, s) => a + s.anomalous0018Or0024Count, 0);
  const anomalousSub1000ShisanCount = primaryExtras.anomalousSub1000ShisanCount + shardEntries.reduce((a, s) => a + s.anomalousSub1000ShisanCount, 0);
  const anomalousSub1000JirekiCount = primaryExtras.anomalousSub1000JirekiCount + shardEntries.reduce((a, s) => a + s.anomalousSub1000JirekiCount, 0);
  const forbiddenPropertyCount = primaryExtras.forbiddenProps.length + shardEntries.reduce((a, s) => a + s.forbiddenPropertyCount, 0);

  const out: ShardedWave3Manifest = {
    schema: SHARDED_READBACK_SCHEMA,
    scope: manifest.scope,
    asOf: manifest.asOf,
    collectedAt: manifest.collectedAt,
    at: new Date().toISOString(),
    live: true,
    url: `${LIVE_URL}/ontology/sql`,
    source: {
      repo: 'network-awai/network-awai-apex',
      commit,
      primaryPath: PRIMARY_REL,
      primarySha256: pr.sha256,
      manifestPath: UPSTREAM_MANIFEST_REL,
    },
    primary: {
      module: primaryMod.name,
      path: PRIMARY_REL,
      lines: manifest.primary.lines,
      bytes: manifest.primary.bytes,
      sha256: pr.sha256,
      kotobaCid: manifest.primary.cid,
      basisCid: pr.basisCid,
      receiptCid: pr.receiptCid!,
      carBytes: primaryCarBytes,
      readback: pr.readback,
      readbackSha256: pr.readbackSha256,
      instances: pr.counts.instances!,
      classCounts: primaryClassCounts,
      wealthBands: primaryExtras.wealthBands,
      jirekiSample: primaryExtras.jirekiSample,
      anomalous0018Or0024Count: primaryExtras.anomalous0018Or0024Count,
      anomalousSub1000ShisanCount: primaryExtras.anomalousSub1000ShisanCount,
      anomalousSub1000JirekiCount: primaryExtras.anomalousSub1000JirekiCount,
      forbiddenPropertyCount: primaryExtras.forbiddenProps.length,
      allMatch: primaryRb.allMatch === true && primaryExtras.anomalous0018Or0024Count === 0 && primaryExtras.anomalousSub1000ShisanCount === 0 && primaryExtras.anomalousSub1000JirekiCount === 0 && primaryExtras.forbiddenProps.length === 0,
    },
    shards: shardEntries,
    aggregate: {
      shardCount: 1 + shardEntries.length,
      extensionShardCount: shardEntries.length,
      totalInstances: pr.counts.instances! + extensionInstances,
      extensionInstances,
      totalCarBytes,
      classTotals: Object.fromEntries(EXPECTED_CLASS_ORDER.map((k) => [k, classTotals[k] ?? 0])),
      wealthBands: sortKeys(wealthBands),
      distinctWealthPeopleCount: rowsByPerson.size,
      multiPointWealthHoldersCount,
      multiRowWealthHoldersCount,
      wikidataP2218Denominator: manifest.wikidataP2218Denominator,
      wikidataP2218Covered: manifest.wikidataP2218Covered,
      wikidataP2218CoveragePct: manifest.wikidataP2218CoveragePct,
      anomalous0018Or0024Count,
      anomalousSub1000ShisanCount,
      anomalousSub1000JirekiCount,
      forbiddenPropertyCount,
      sanitizedDateVerifications,
    },
    guards: {
      storageBackend: 'backblaze-b2',
      r2Used: false,
      canonicalModuleEdited: false,
      observationsInvented: false,
      piiExcluded: true,
      fullTextBytesHeld: 0,
      secretBytesHeld: 0,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      rankingDisabled: true,
      influencePercentageDisabled: true,
      psychographicScoringDisabled: true,
    },
    allMatch: false,
  };
  out.allMatch =
    out.primary.allMatch &&
    shardEntries.every((s) => s.allMatch) &&
    anomalous0018Or0024Count === 0 &&
    anomalousSub1000ShisanCount === 0 &&
    anomalousSub1000JirekiCount === 0 &&
    forbiddenPropertyCount === 0 &&
    sanitizedDateVerifications.length === SANITIZED_IDS.length &&
    sanitizedDateVerifications.every((sv) => sv.asOfDate === 'unknown' && sv.datePrecision === 'unknown');

  fs.writeFileSync(SHARDS_MANIFEST_PATH, JSON.stringify(out, null, 2) + '\n');
  process.stdout.write(
    JSON.stringify({
      allMatch: out.allMatch,
      totalInstances: out.aggregate.totalInstances,
      totalCarBytes: out.aggregate.totalCarBytes,
      classTotals: out.aggregate.classTotals,
      wealthBands: out.aggregate.wealthBands,
      distinctWealthPeopleCount: out.aggregate.distinctWealthPeopleCount,
      multiPointWealthHoldersCount: out.aggregate.multiPointWealthHoldersCount,
      anomalous0018Or0024Count,
      anomalousSub1000ShisanCount,
      anomalousSub1000JirekiCount,
      forbiddenPropertyCount,
      sanitizedDateVerifications,
    }, null, 2) + '\n',
  );
  if (!out.allMatch) process.exitCode = 1;
}

async function checkLive(): Promise<string[]> {
  const m = readJson(SHARDS_MANIFEST_PATH) as ShardedWave3Manifest;
  const errs: string[] = [];
  const targets = [
    { label: 'primary', path: m.primary.path, basisCid: m.primary.basisCid, sha256: m.primary.sha256, instances: m.primary.instances },
    ...m.shards.map((s) => ({ label: s.shardId, path: s.path, basisCid: s.basisCid, sha256: s.sha256, instances: s.instances })),
  ];
  for (const t of targets) {
    try {
      const k = rowsOf(await sqlLive(t.basisCid, 'SELECT path, commit, sha256, classes, properties, relations, instances FROM KotobaModule'))[0] ?? {};
      if (k.path !== t.path || k.commit !== m.source.commit || k.sha256 !== t.sha256 || Number(k.instances) !== t.instances) {
        errs.push(`${t.label}: live KotobaModule mismatch ${JSON.stringify(k)}`);
      } else {
        process.stdout.write(`live ${t.label.padEnd(10)} ${t.basisCid} instances=${t.instances}\n`);
      }
    } catch (e: any) {
      errs.push(`${t.label}: ${e?.message ?? e}`);
    }
  }
  return errs;
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  const rev = String(flags.commit || 'HEAD');
  switch (cmd) {
    case 'build':
      await cmdBuild(String(flags.apex || ''), rev);
      return;
    case 'publish':
      await cmdPublish();
      return;
    case 'readback':
      await cmdReadback(String(flags.apex || ''), rev, Boolean(flags.live));
      return;
    case 'check': {
      const errs = checkWave3Shards();
      if (flags.live) errs.push(...(await checkLive()));
      for (const e of errs) process.stderr.write(`jinbutsu-wave3-shards: ${e}\n`);
      if (errs.length) process.exit(1);
      const m = readJson(SHARDS_MANIFEST_PATH) as ShardedWave3Manifest;
      process.stdout.write(
        `jinbutsu-wave3-shards: no drift (1 primary + ${m.shards.length} extension shards, ${m.aggregate.totalInstances} instances${flags.live ? ', live' : ''})\n`,
      );
      return;
    }
    default:
      process.stderr.write('Usage: jinbutsu-wave3-shards.mts build|publish|readback|check\n');
      process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    process.stderr.write(`jinbutsu-wave3-shards: ${e?.stack ?? e}\n`);
    process.exit(1);
  });
}
