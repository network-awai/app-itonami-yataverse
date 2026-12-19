// 金融・法律 ontology CLI (codex:kinyu-horitsu-ontology-sql). Informational only, not legal advice.
//
//   node scripts/kinyu-horitsu.mts fetch                 download public sources into the raw cache (e-Gov API v2, FSA .xlsx, METI .pdf)
//   node scripts/kinyu-horitsu.mts extract               raw cache -> ontology/kinyu-horitsu/data/*.json (committed)
//   node scripts/kinyu-horitsu.mts build                 data + curated -> validated facts -> pinned shards + manifest (local CAS)
//   node scripts/kinyu-horitsu.mts sql "<SELECT ...>"    read-only Ontology SQL over every verified shard
//   node scripts/kinyu-horitsu.mts examples              run the stored SqlView SELECTs
//   node scripts/kinyu-horitsu.mts publish               car-put every shard (and the manifest block) to yataverse.com (Backblaze B2)
//   node scripts/kinyu-horitsu.mts live-sql [<SELECT>]   POST /ontology/sql on yataverse.com against the published core shard
//   node scripts/kinyu-horitsu.mts coverage              counts + not-obtainable list (JSON)
//   node scripts/kinyu-horitsu.mts check-contract <file> run the checker on an owner-supplied contract (requiresOwner; stays local)
//   node scripts/kinyu-horitsu.mts template              print the contract input template
//   node scripts/kinyu-horitsu.mts kotoba                regenerate ontology/kinyu-horitsu/kinyu-horitsu.kotoba
//
// No port is opened (8788 untouched), no Durable Object, no R2: shards go to the yataverse.com block store (B2).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CODEC_DAG_CBOR, cidFor } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { parseEgovLaw, excerpt, type EgovNode } from '../src/kinyu-horei.mts';
import { FSA_SOURCES, METI_SOURCES, parseFsaXlsx, parseMetiText } from '../src/kinyu-registry.mts';
import { CONTRACT_TEMPLATE, KinyuStore, MANIFEST_SCHEMA, MENSEKI, SCOPE, buildShard, checkContract, datasetSql, kotobaModule, openDataset, shardFacts, typeOf, type Manifest, type ShardRef } from '../src/kinyu-horitsu.mts';
import { DATA_DIR, buildDataset, coverage } from '../src/kinyu-dataset.mts';
import { HOREI_CATALOG, KO_LEVEL, NOT_OBTAINABLE, RETRIEVED_AT, SQL_VIEWS } from '../ontology/kinyu-horitsu/curated.mts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = process.env.YATAVERSE_KINYU_RAW ?? path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'yataverse-kinyu', 'raw');
const UA = 'Mozilla/5.0 (compatible; yataverse-kinyu-horitsu/1; public-primary-sources)';
const LIVE = process.env.YATAVERSE_URL ?? 'https://yataverse.com';
const out = (x: unknown) => process.stdout.write(JSON.stringify(x, null, 2) + '\n');

async function get(url: string, file: string) {
  if (!/^https:\/\//.test(url)) throw new Error(`refusing non-https ${url}`);
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'ja' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return bytes.length;
}

async function cmdFetch() {
  const log: Record<string, unknown>[] = [];
  for (const law of HOREI_CATALOG) {
    const url = `https://laws.e-gov.go.jp/api/2/law_data/${law.lawId}?law_full_text_format=json`;
    try { log.push({ url, bytes: await get(url, path.join(RAW, 'egov', `${law.lawId}.json`)) }); } catch (e) { log.push({ url, error: String(e) }); }
  }
  for (const s of FSA_SOURCES) {
    try { log.push({ url: s.url, bytes: await get(s.url, path.join(RAW, 'fsa', `${s.file}.xlsx`)) }); } catch (e) { log.push({ url: s.url, error: String(e) }); }
  }
  for (const s of METI_SOURCES) {
    const pdf = path.join(RAW, 'meti', `${s.file}.pdf`);
    try {
      log.push({ url: s.url, bytes: await get(s.url, pdf) });
      // pdftotext (poppler) reads the PDF; the PDF itself is never executed.
      execFileSync('pdftotext', ['-layout', pdf, pdf.replace(/\.pdf$/, '.txt')]);
    } catch (e) { log.push({ url: s.url, error: String(e) }); }
  }
  out({ raw: RAW, fetched: log });
}

function cmdExtract() {
  const at = new Date().toISOString();
  fs.mkdirSync(path.join(DATA_DIR, 'horei'), { recursive: true });
  const summary: Record<string, unknown>[] = [];
  for (const law of HOREI_CATALOG) {
    const f = path.join(RAW, 'egov', `${law.lawId}.json`);
    if (!fs.existsSync(f)) { summary.push({ lawId: law.lawId, error: 'not fetched' }); continue; }
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    const rev = d.revision_info ?? {};
    const arts = parseEgovLaw(d.law_full_text as EgovNode);
    const articles = arts.map((a) => {
      const key = `${law.lawId}:${a.jo}`;
      const row: Record<string, unknown> = { jo: a.jo, joLabel: a.joLabel, midashi: a.midashi, hen: a.hen, sho: a.sho, setsu: a.setsu, sakujo: a.deleted, bassui: excerpt(a.ko[0]?.text), koCount: a.ko.length };
      if (KO_LEVEL.has(key)) row.ko = a.ko.map((k) => ({ ko: k.ko, bassui: excerpt(k.text), go: k.go.map((g) => ({ go: g.go, bassui: excerpt(g.text) })) }));
      return row;
    });
    const data = { lawId: law.lawId, meisho: rev.law_title ?? law.meisho, horeiBango: d.law_info?.law_num ?? null, lawRevisionId: rev.law_revision_id ?? null, sekoubi: rev.amendment_enforcement_date ?? null, retrievedAt: fs.statSync(f).mtime.toISOString(), sourceUrl: `https://laws.e-gov.go.jp/api/2/law_data/${law.lawId}`, articles };
    fs.writeFileSync(path.join(DATA_DIR, 'horei', `${law.lawId}.json`), JSON.stringify(data, null, 1) + '\n');
    summary.push({ lawId: law.lawId, meisho: data.meisho, articles: articles.length, revision: data.lawRevisionId });
  }
  const rows = [];
  const sources = [];
  for (const s of FSA_SOURCES) {
    const f = path.join(RAW, 'fsa', `${s.file}.xlsx`);
    if (!fs.existsSync(f)) continue;
    const r = parseFsaXlsx(new Uint8Array(fs.readFileSync(f)), s);
    rows.push(...r); sources.push({ file: s.file, url: s.url, asOf: r[0]?.asOf ?? null, rows: r.length });
  }
  for (const s of METI_SOURCES) {
    const f = path.join(RAW, 'meti', `${s.file}.txt`);
    if (!fs.existsSync(f)) continue;
    const r = parseMetiText(fs.readFileSync(f, 'utf8'), s);
    rows.push(...r); sources.push({ file: s.file, url: s.url, asOf: r[0]?.asOf ?? null, rows: r.length });
  }
  fs.writeFileSync(path.join(DATA_DIR, 'registry.json'), JSON.stringify({ retrievedAt: at, note: '代表者名・電話番号は保持しない (法人名・法人番号・所在地・登録番号のみ)', sources, rows }, null, 1) + '\n');
  out({ dataDir: path.relative(ROOT, DATA_DIR), horei: summary, registry: sources });
}

async function cmdBuild() {
  const ds = await buildDataset();
  if (!ds.validation.ok) { out({ ok: false, errors: ds.validation.errors.slice(0, 50), errorCount: ds.validation.errors.length }); process.exit(1); }
  const store = new KinyuStore();
  const shards: ShardRef[] = [];
  for (const d of ds.domains) {
    shardFacts(d.facts).forEach((part, i) => {
      const built = buildShard(`kinyu-horitsu/${d.domain}/${i}`, part);
      store.putCar(built.basisCid, built.car);
      fs.mkdirSync(path.join(store.dir, 'carv1'), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(store.dir, 'carv1', `${built.basisCid}.car`), built.carV1, { mode: 0o600 });
      const counts: Record<string, number> = {};
      for (const f of part) counts[typeOf(f)] = (counts[typeOf(f)] ?? 0) + 1;
      shards.push({ domain: d.domain, part: i, basisCid: built.basisCid, facts: part.length, counts });
    });
  }
  const manifest: Manifest = { schema: MANIFEST_SCHEMA, scope: SCOPE, at: RETRIEVED_AT, prev: store.head(), shards, coverage: coverage(ds.all), notObtainable: NOT_OBTAINABLE, menseki: MENSEKI };
  const cid = store.putManifest(manifest);
  out({ ok: true, manifestCid: cid, shards: shards.length, facts: ds.all.length, siblingKiyakuJo: ds.sibling, warnings: ds.validation.warnings.length, core: shards.find((s) => s.domain === 'core') });
}

function cmdSql(sql: string) {
  const store = new KinyuStore();
  const d = openDataset(store);
  const res = datasetSql(d.snapshot, sql);
  out({ manifestCid: d.manifestCid, shards: d.shards, ...res });
}

function cmdExamples() {
  const store = new KinyuStore();
  const d = openDataset(store);
  const results = SQL_VIEWS.map((v) => { try { const r = datasetSql(d.snapshot, v.sql, 50); return { viewId: v.viewId, meisho: v.meisho, sql: v.sql, rows: r.rows }; } catch (e) { return { viewId: v.viewId, sql: v.sql, error: String(e) }; } });
  out({ manifestCid: d.manifestCid, menseki: MENSEKI, results });
}

function cmdPublish() {
  const store = new KinyuStore();
  const head = store.head();
  if (!head) throw new Error('no manifest; run build');
  const m = store.getManifest(head);
  const results = [];
  for (const s of m.shards) {
    const car = path.join(store.dir, 'carv1', `${s.basisCid}.car`);
    try {
      const r = execFileSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'car-put', car], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      results.push({ domain: s.domain, part: s.part, basisCid: s.basisCid, ok: true, out: r.trim().split('\n').slice(-1)[0].slice(0, 200) });
    } catch (e) { results.push({ domain: s.domain, part: s.part, basisCid: s.basisCid, ok: false, error: String((e as { stderr?: string }).stderr ?? e).slice(0, 300) }); }
  }
  const mf = path.join(store.dir, 'blocks', head);
  let manifest: unknown;
  try { manifest = execFileSync(process.execPath, [path.join(ROOT, 'bin/yataverse.mts'), 'put', '--codec', 'dag-cbor', mf], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').slice(-1)[0].slice(0, 200); } catch (e) { manifest = { error: String((e as { stderr?: string }).stderr ?? e).slice(0, 300) }; }
  out({ manifestCid: head, manifest, shards: results });
}

async function cmdLiveSql(sql: string | undefined) {
  const store = new KinyuStore();
  const m = store.getManifest(store.head()!);
  const core = m.shards.find((s) => s.domain === 'core')!;
  const queries = sql ? [sql] : SQL_VIEWS.filter((v) => !/FROM (Jigyosha|HoreiJo) /.test(v.sql) || v.viewId === 'view:article-constraints' || v.viewId === 'view:web-full-prepayment').map((v) => v.sql);
  const results = [];
  for (const q of queries) {
    const t0 = Date.now();
    const res = await fetch(`${LIVE}/ontology/sql`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ cid: core.basisCid, query: q }) });
    const body = await res.json().catch(() => null) as Record<string, any> | null;
    results.push({ status: res.status, ms: Date.now() - t0, cache: res.headers.get('x-yataverse-snapshot-cache'), query: q, rowCount: body?.result?.rows?.length ?? body?.rows?.length ?? null, sample: (body?.result?.rows ?? body?.rows ?? []).slice(0, 3), error: body?.ok === false ? body : undefined });
  }
  out({ endpoint: `${LIVE}/ontology/sql`, basisCid: core.basisCid, probedAt: new Date().toISOString(), results });
}

async function cmdCoverage() {
  const ds = await buildDataset();
  out({ scope: SCOPE, coverage: coverage(ds.all), siblingKiyakuJo: ds.sibling, validation: { ok: ds.validation.ok, errors: ds.validation.errors.length, warnings: ds.validation.warnings.length }, notObtainable: NOT_OBTAINABLE, menseki: MENSEKI });
}

function cmdCheckContract(file: string) {
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (input.schema !== CONTRACT_TEMPLATE.schema) throw new Error(`expected schema ${CONTRACT_TEMPLATE.schema}`);
  // Outcomes only: no clause text leaves this process.
  out({ requiresOwner: true, menseki: MENSEKI, kiyakuId: input.kiyakuId, results: checkContract(input).map((r) => ({ ...r })) });
}

const [cmd, ...args] = process.argv.slice(2);
const run: Record<string, () => unknown> = {
  fetch: cmdFetch, extract: cmdExtract, build: cmdBuild, sql: () => cmdSql(args.join(' ')), examples: cmdExamples, publish: cmdPublish,
  'live-sql': () => cmdLiveSql(args.length ? args.join(' ') : undefined), coverage: cmdCoverage, 'check-contract': () => cmdCheckContract(args[0]),
  template: () => out(CONTRACT_TEMPLATE), kotoba: () => { fs.writeFileSync(path.join(ROOT, 'ontology/kinyu-horitsu/kinyu-horitsu.kotoba'), kotobaModule()); out({ written: 'ontology/kinyu-horitsu/kinyu-horitsu.kotoba' }); },
  status: () => { const s = new KinyuStore(); const h = s.head(); out({ dir: s.dir, head: h, manifest: h ? s.getManifest(h) : null }); },
  manifestCid: () => { const s = new KinyuStore(); out({ cid: cidFor(encodeDagCbor(s.getManifest(s.head()!)), CODEC_DAG_CBOR) }); },
};
if (!cmd || !run[cmd]) { process.stderr.write(`usage: node scripts/kinyu-horitsu.mts ${Object.keys(run).join('|')}\n`); process.exit(2); }
await run[cmd]();
