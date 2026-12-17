// World ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world).
//
// The network-awai-apex collectors already persisted their parsed rows to the Yataverse bytes plane
// (Backblaze B2 behind https://yataverse.com, never R2): gaika-junbi (reserves), koshoku (public
// offices), tsuka-kawase (rate observations and mid-rates) and jyuyo-infra (Kokka, registry and
// sanctions probes). Each run left a DAG-CBOR manifest whose blocks are raw NDJSON shards; the
// manifest CIDs are in network-awai-apex ontology/evidence/*-receipt.json.
//
// This module reads those shards back from B2 by CID (every block verified against its CID), maps
// them to ObjectTypes keyed by ISO 3166-1 alpha-2 (kokkaId) and an as-of date (kijunBi), pins them as
// yataverse.ontology.snapshot/v1 snapshots the public Worker accepts, and queries them read-only with
// the Ontology SQL engine, locally or at POST https://yataverse.com/ontology/sql {cid, query}.
//
// Unknown is never zero: a value the source does not publish is NULL with a reason column
// (riyu / ketsuraku), and a zero appears only where the source printed 0.
//
// SeisaiKankei and KokkaCiRegistry rows have no B2 shard of their own (only their probe outcomes do).
// They are read from the canonical jyuyo-infra.kotoba at a pinned commit, extracted to
// ontology/sekai/jyuyo-infra-instances.json with the source sha256, and persisted to B2 inside the
// kokka snapshot. The sanctions model is kept: screenCollection allows public read-only probing,
// screenDistribution denies by default (no owner clearance is recorded here), and there is no
// revenue column anywhere. Personal data is limited to the public office records already on B2.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODEC_DAG_CBOR, cidFor, cidFromBytes, verifyBlock } from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql } from './ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const CONNECTOR = 'sekai';
export const MANIFEST_SCHEMA = 'yataverse.sekai.manifest/v1';
export const READBACK_SCHEMA = 'yataverse.sekai.readback-receipt/v1';
export const LIVE_URL = 'https://yataverse.com';
/** A short RDF base: every quad repeats its predicate IRI, and the Worker caps a snapshot at 8 MiB. */
export const BASE_IRI = 'urn:sekai:';

const s = 'string', l = 'long', b = 'boolean';
/** Provenance on every fact: the B2 block (raw CID) it was read from and its state. */
const PROV = { genCid: s, jotai: s } as const;

type Attr = Record<string, string>;
export interface ObjectTypeDef { id: string; name: string; meaning: string; titleProperty: string; attributes: Attr }
const ot = (id: string, name: string, meaning: string, titleProperty: string, attributes: Attr, prov = true): ObjectTypeDef =>
  ({ id, name, meaning, titleProperty, attributes: prov ? { ...attributes, ...PROV } : attributes });

/** Monthly and annual IMF International Liquidity series (IMF codes), and the World Bank WDI series. */
export const IMF_SERIES = { trgmv: 'TRGMV_REVS', rxf11: 'RXF11_REVS', rxf11fx: 'RXF11FX_REVS', rxdr: 'RXDR_REVS', trrpimf: 'TRRPIMF_REVS' } as const;
export const WB_SERIES = { wbTotal: 'FI.RES.TOTL.CD', wbExGold: 'FI.RES.XGLD.CD' } as const;
const SERIES_COLS = { trgmv: s, rxf11: s, rxf11fx: s, rxdr: s, trrpimf: s } as const;

export const OBJECT_TYPES: ObjectTypeDef[] = [
  // kokka snapshot (the join hub)
  ot('Kokka', '国家', 'A state or territory keyed by ISO 3166-1 alpha-2 (jyuyo-infra Kokka, 249 rows; gaika-junbi KokkaFugo marks the 195 states).', 'namaeEn',
    { kokkaId: s, iso3: s, m49: s, namaeEn: s, unChii: s, chiikiM49: s, gaikaTaisho: b, tsukaCodes: s, chiikiShutaiId: s }),
  ot('KokkaTsuka', '国家通貨', 'A currency a state uses (gaika-junbi KokkaFugo tsukaCodes), one row per pair.', 'tsukaCode',
    { kokkaId: s, tsukaCode: s }),
  ot('KoshokuWaku', '公職枠', 'One office of one of the 195 states: the holder named in the B2 office lists, or NULL with the reason.', 'wakuId',
    { wakuId: s, kokkaId: s, koshoku: s, namae: s, shokumei: s, genten: s, kijunBi: s, risutoBi: s, ninzu: l, riyu: s }),
  ot('JunbiSaishin', '外貨準備(最新)', 'Latest published total reserves (IMF TRGMV_REVS monthly and annual, World Bank FI.RES.TOTL.CD) per holder; NULL with riyu when not published.', 'holder',
    { holder: s, kokkaId: s, chiikiShutaiId: s, getsujiJiten: s, getsujiTrgmv: s, nenjiJiten: s, nenjiTrgmv: s, wbJiten: s, wbTotal: s, kijunBi: s, riyu: s, getsujiSnapshot: s, nenjiSnapshot: s }),
  ot('ChukanRate', '仲値', 'tsuka-kawase ChukanRate: USD mid-rate per currency from independent public groups; rate NULL unless hantei = ok.', 'sakiTsuka',
    { chukanId: s, motoTsuka: s, sakiTsuka: s, rate: s, dokuritsuSu: l, groups: s, kairiBps: l, hantei: s, keisanAt: s, riyu: s }),
  ot('SeisaiKankei', '制裁関係', 'jyuyo-infra SeisaiKankei, flat and two-sided: issuer > target, instrument, scope, stance as the issuer states it. No ranking, no revenue.', 'kankeiId',
    { kankeiId: s, hakkosha: s, hakkoshaShubetsu: s, taisho: s, taishoShubetsu: s, sochi: s, sochiShubetsu: s, kitei: s, hanI: s, hanIBunya: s, hokyo: s, tachiba: s, tachibaGen: s, tachibaKakunin: s, shushuUrl: s, koryoku: s, dokuritsuSengenId: s, kakuninOutcome: s, kakuninStatus: l }),
  ot('KokkaScreen', '国家スクリーン', 'Per state: screenCollection (public read-only probing, allowed) and screenDistribution (deny by default; no owner clearance recorded here).', 'kokkaId',
    { kokkaId: s, screenCollection: s, screenDistribution: s, haifuKyokaId: s, riyu: s, kisokuIds: s, seisaiTaishoSu: l, seisaiHakkoSu: l, directRevenue: b }),
  ot('SekaiShard', 'シャード索引', 'Which snapshot holds the time series of a holder: the per-state lookup for junbi-getsuji / junbi-nenji.', 'shardId',
    { shardId: s, holder: s, kokkaId: s, kind: s, snapshot: s, basisCid: s, rows: l }),
  ot('SqlView', 'SQLビュー', 'The documented example queries, stored as data with the snapshot they run on.', 'name',
    { name: s, snapshot: s, sql: s, setsumei: s }),
  // koshoku snapshot (office records as stored on B2)
  ot('KoshokuKiroku', '公職記録', 'One office-holder row from an official list on B2: UN Protocol, CIA World Leaders, World Bank Group governors.', 'namae',
    { kirokuId: s, kokkaId: s, koshoku: s, yaku: s, namae: s, shokumei: s, kikan: s, junban: l, ninmeiBi: s, kijunBi: s, chuki: s, genten: s, risutoBi: s }),
  ot('KoshokuShogo', '公職照合', 'A curated holder checked against its official page (koshoku curated-match).', 'shogoKey',
    { shogoKey: s, kokkaId: s, koshoku: s, namae: s, kaishiBi: s, sourceUrl: s, matched: b }),
  ot('KoshokuPeji', '公職ページ', 'An official office page the collector fetched, with its status and hash.', 'sourceUrl',
    { sourceUrl: s, status: s, httpStatus: l, sha256: s }),
  // kansoku snapshot (probes, registries, rate observations)
  ot('KokkaCiRegistry', '重要インフラ所管', 'jyuyo-infra KokkaCiRegistry: the national critical-infrastructure authority, CSIRT, procurement and standards bodies.', 'registryId',
    { registryId: s, kokkaId: s, wave: l, ciShiyoshoId: s, bunyaSu: l, bunyaGen: s, kankatsuKikan: s, kankatsuUrl: s, csirt: s, chotatsuUrl: s, hyojunKikan: s, hyojunUrl: s, kokusaiShudan: s, kakuninJotai: s, kakuninBi: s }),
  ot('ShushuProbe', '収集プローブ', 'A public source URL probe (gaika-junbi, koshoku, jyuyo-infra): observed, refused and unreachable kept apart.', 'url',
    { probeId: s, collector: s, kind: s, refId: s, kokkaId: s, kijunBi: s, url: s, host: s, status: l, contentType: s, lastModified: s, outcome: s }),
  ot('Moura', '網羅率', 'jyuyo-infra coverage measure: numerator, denominator, unknown.', 'sokuteiId',
    { sokuteiId: s, jiku: s, bunshi: l, bunbo: l, michi: l, bunboGen: s }),
  ot('RateKansoku', 'レート観測', 'tsuka-kawase RateKansoku: one published reference rate of one public source.', 'kansokuId',
    { kansokuId: s, rateGenId: s, motoTsuka: s, sakiTsuka: s, rate: s, kansokuAt: s }),
  // time series snapshots
  ot('JunbiGetsuji', '外貨準備(月次)', 'IMF International Liquidity monthly, one row per holder and month; a series the IMF did not publish is NULL and listed in ketsuraku.', 'jiten',
    { holder: s, kokkaId: s, jiten: s, kijunBi: s, ...SERIES_COLS, ketsuraku: s }, false),
  ot('JunbiNenji', '外貨準備(年次)', 'IMF International Liquidity annual and World Bank WDI, one row per holder and year; missing series are NULL and listed in ketsuraku.', 'jiten',
    { holder: s, kokkaId: s, jiten: s, kijunBi: s, ...SERIES_COLS, wbTotal: s, wbExGold: s, ketsuraku: s }, false),
  ot('CoferKosei', 'COFER構成', 'IMF COFER: allocated reserves by currency for a group of holders and a quarter.', 'coferId',
    { coferId: s, gun: s, transformation: s, currency: s, jiten: s, value: s }),
];

export const LINK_TYPES = [
  { apiName: 'tsukaKokka', source: 'KokkaTsuka', property: 'kokkaId', target: 'Kokka' },
  { apiName: 'wakuKokka', source: 'KoshokuWaku', property: 'kokkaId', target: 'Kokka' },
  { apiName: 'saishinKokka', source: 'JunbiSaishin', property: 'kokkaId', target: 'Kokka' },
  { apiName: 'screenKokka', source: 'KokkaScreen', property: 'kokkaId', target: 'Kokka' },
  { apiName: 'shardKokka', source: 'SekaiShard', property: 'kokkaId', target: 'Kokka' },
  { apiName: 'seisaiTaisho', source: 'SeisaiKankei', property: 'taisho', target: 'Kokka' },
  { apiName: 'seisaiHakkosha', source: 'SeisaiKankei', property: 'hakkosha', target: 'Kokka' },
] as const;

/** Which snapshot carries which ObjectTypes. */
export const SNAPSHOT_TYPES: Record<string, string[]> = {
  kokka: ['Kokka', 'KokkaTsuka', 'KoshokuWaku', 'JunbiSaishin', 'ChukanRate', 'SeisaiKankei', 'KokkaScreen', 'SekaiShard', 'SqlView'],
  koshoku: ['Kokka', 'KoshokuKiroku', 'KoshokuShogo', 'KoshokuPeji'],
  kansoku: ['KokkaCiRegistry', 'ShushuProbe', 'Moura', 'RateKansoku'],
  cofer: ['CoferKosei'],
  'junbi-nenji': ['JunbiNenji'],
  'junbi-getsuji': ['JunbiGetsuji'],
};

export type Fact = Record<string, unknown> & { id: string; connectorId: string };
const ATTRS = new Map<string, string[]>(OBJECT_TYPES.map((o) => [o.id, Object.keys(o.attributes)]));
export const typeOf = (f: Fact) => f.id.slice(0, f.id.indexOf(':'));

export function fact(type: string, key: string, props: Record<string, unknown>): Fact {
  const names = ATTRS.get(type);
  if (!names) throw new Error(`sekai: unknown ObjectType ${type}`);
  for (const k of Object.keys(props)) if (!names.includes(k)) throw new Error(`sekai: ${type} has no property ${k}`);
  const id = `${type}:${key}`;
  const out: Fact = { id, iri: `urn:sk:${crypto.createHash('sha256').update(id).digest('hex').slice(0, 16)}`, connectorId: `${CONNECTOR}.${type}` };
  for (const k of names) { const v = props[k]; out[k] = v === undefined || v === '' ? null : v; }
  return out;
}

// ── B2 source shards ─────────────────────────────────────────────────────────

export interface SourcePin { collector: string; manifestCid: string; receipt: string; runId: string }
export interface SourcesFile {
  schema: string; apexCommit: string; target: string;
  manifests: SourcePin[];
  /** koshoku receipt listDates: the date printed on the UN Protocol list and the World Bank governors list. */
  listDates: { unProtocol: string; wbgGovernors: string };
  kotoba: { path: string; sha256: string; extracted: { SeisaiKankei: number; KokkaCiRegistry: number } };
}

/** verifyBlock returns a boolean; a block that does not hash to its CID is refused, never used. */
export function mustVerify(cid: string, bytes: Uint8Array): Uint8Array {
  if (!verifyBlock(cid, bytes)) throw new Error(`sekai: block does not match its CID ${cid}`);
  return bytes;
}

export function defaultCacheDir(): string {
  return process.env.YATAVERSE_SEKAI_CACHE ?? path.join(os.homedir(), '.cache/yataverse-sekai/blocks');
}

/** GET one block from the Yataverse bytes plane (B2), verify it against its CID, cache it. */
export async function fetchBlock(cid: string, opts: { url?: string; cacheDir?: string; fetchImpl?: typeof fetch } = {}): Promise<Uint8Array> {
  const dir = opts.cacheDir ?? defaultCacheDir();
  const p = path.join(dir, cid);
  if (fs.existsSync(p)) return mustVerify(cid, new Uint8Array(fs.readFileSync(p)));
  const f = opts.fetchImpl ?? fetch;
  const res = await f(new URL(`/ipfs/${cid}`, opts.url ?? LIVE_URL), { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`sekai: GET /ipfs/${cid} HTTP ${res.status}`);
  const bytes = mustVerify(cid, new Uint8Array(await res.arrayBuffer()));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(p + '.tmp', bytes, { mode: 0o600 }); fs.renameSync(p + '.tmp', p);
  return bytes;
}

const get = (m: unknown, k: string): any => (m instanceof Map ? m.get(k) : (m as any)?.[k]);
function cidString(c: any): string {
  if (typeof c === 'string') return c;
  const bytes = c?.cid ?? c?.bytes ?? c;
  if (bytes instanceof Uint8Array) return cidFromBytes(bytes);
  if (bytes && typeof bytes === 'object') return cidFromBytes(Uint8Array.from(Object.values(bytes) as number[]));
  throw new Error('sekai: manifest block has no CID');
}

export interface ShardBlock { role: string; cid: string }
/** The manifest's raw shard blocks (role -> CID). */
export function manifestBlocks(bytes: Uint8Array): { runId: string; blocks: ShardBlock[] } {
  const v = decodeDagCbor(bytes).value;
  const blocks = (get(v, 'blocks') ?? []).map((x: unknown) => ({ role: String(get(x, 'role')), cid: cidString(get(x, 'cid')) }));
  return { runId: String(get(v, 'runId') ?? ''), blocks };
}

export const ndjson = (bytes: Uint8Array): Record<string, any>[] =>
  new TextDecoder().decode(bytes).split('\n').filter((x) => x.trim()).map((x) => JSON.parse(x));

/** All shards of every pinned manifest, grouped `<collector>:<role without #n>` -> rows with their block CID. */
export interface SourceRows { runIds: Record<string, string>; roles: Record<string, { cid: string; rows: Record<string, any>[] }[]> }
export async function readSources(pins: SourcePin[], opts: { url?: string; cacheDir?: string; fetchImpl?: typeof fetch } = {}): Promise<SourceRows> {
  const out: SourceRows = { runIds: {}, roles: {} };
  for (const pin of pins) {
    const m = manifestBlocks(await fetchBlock(pin.manifestCid, opts));
    out.runIds[pin.collector] = m.runId;
    for (const bl of m.blocks) {
      const key = `${pin.collector}:${bl.role.replace(/#\d+$/, '')}`;
      (out.roles[key] ??= []).push({ cid: bl.cid, rows: ndjson(await fetchBlock(bl.cid, opts)) });
    }
  }
  return out;
}

// ── Canonical kotoba instances (SeisaiKankei, KokkaCiRegistry) ───────────────

type KVal = string | number | boolean | null | KVal[];
/** Read `(instance :ns/Class :id (:key value) ...)` forms; values are strings, numbers, keywords or [vectors]. */
export function kotobaInstances(text: string, classes: string[]): { cls: string; id: string; props: Record<string, KVal> }[] {
  const out: { cls: string; id: string; props: Record<string, KVal> }[] = [];
  let i = 0;
  const ws = () => { while (i < text.length) { if (/\s/.test(text[i])) i++; else if (text[i] === ';') { while (i < text.length && text[i] !== '\n') i++; } else break; } };
  const atom = (): KVal => {
    ws();
    const c = text[i];
    if (c === '"') {
      let j = i + 1, str = '';
      while (text[j] !== '"') { if (text[j] === '\\') { str += JSON.parse(`"${text.slice(j, j + 2)}"`); j += 2; } else str += text[j++]; }
      i = j + 1; return str;
    }
    if (c === '[') { i++; const arr: KVal[] = []; for (;;) { ws(); if (text[i] === ']') { i++; return arr; } arr.push(atom()); } }
    let j = i; while (j < text.length && !/[\s()\[\]]/.test(text[j])) j++;
    const tok = text.slice(i, j); i = j;
    if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
    if (tok === 'true' || tok === 'false') return tok === 'true';
    if (tok === 'nil') return null;
    return tok;
  };
  const re = /\(instance\s+:([\w.-]+\/[\w-]+)\s+:([^\s()]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const cls = m[1].split('/')[1];
    if (!classes.includes(cls)) continue;
    i = re.lastIndex;
    const props: Record<string, KVal> = {};
    for (;;) {
      ws();
      if (text[i] === ')') break;
      if (text[i] !== '(') throw new Error(`sekai: kotoba instance ${m[2]}: unexpected ${text.slice(i, i + 20)}`);
      i++; ws();
      let j = i; while (!/[\s)]/.test(text[j])) j++;
      const key = text.slice(i + 1, j); i = j;
      props[key] = atom(); ws();
      if (text[i] !== ')') throw new Error(`sekai: kotoba instance ${m[2]}: property ${key} has more than one value`);
      i++;
    }
    out.push({ cls, id: m[2], props });
    re.lastIndex = i;
  }
  return out;
}

const camel = (k: string) => k.replace(/-([a-z])/g, (_x, c) => c.toUpperCase()).replace(/-i$/, 'I');
const flat = (v: KVal): unknown => (Array.isArray(v) ? (v.length ? v.join(',') : null) : v);

// ── Facts ────────────────────────────────────────────────────────────────────

export interface Extracted { SeisaiKankei: Record<string, KVal>[]; KokkaCiRegistry: Record<string, KVal>[] }

const OFFICES = ['head-of-state', 'head-of-government', 'foreign-minister', 'finance-minister', 'central-bank-governor'] as const;
const OFFICE_SOURCE: Record<string, string> = { 'head-of-state': 'un-protocol', 'head-of-government': 'un-protocol', 'foreign-minister': 'un-protocol', 'finance-minister': 'cia-world-leaders', 'central-bank-governor': 'cia-world-leaders' };
/** Holders in the IMF data that are not a state: the regional reserve holders. */
export const REGIONAL_HOLDERS: Record<string, string> = { BCE: 'chiiki:bceao', BEA: 'chiiki:beac', ECB: 'chiiki:ecb', EZB: 'chiiki:eccb' };

const dateOfMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const yearEnd = (y: string) => `${y}-12-31`;
const one = (src: SourceRows, key: string) => { const r = src.roles[key]; if (!r?.length) throw new Error(`sekai: no B2 shard ${key}`); return r; };
const rowsOf = (src: SourceRows, key: string) => one(src, key).flatMap((sh) => sh.rows.map((row) => ({ row, cid: sh.cid })));

export interface WorldFacts { bySnapshot: Record<string, Fact[]>; seriesHolders: { getsuji: Map<string, Fact[]>; nenji: Map<string, Fact[]> }; sourceRowCounts: Record<string, number> }

/** Map the B2 rows to facts. Time series come back grouped by holder; `pack` assigns them to snapshots. */
export function worldFacts(src: SourceRows, ext: Extracted, listDates: { unProtocol: string; wbgGovernors: string }): WorldFacts {
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(src.roles)) counts[k] = v.reduce((n, sh) => n + sh.rows.length, 0);

  // Kokka: the 249 jyuyo-infra rows, flagged with the 195 gaika-junbi states and their currencies.
  const gk = new Map(rowsOf(src, 'gaika-junbi:kokka').map((x) => [x.row.kokkaId as string, x]));
  const iso3To2 = new Map<string, string>();
  const kokka: Fact[] = [], kokkaTsuka: Fact[] = [];
  for (const { row, cid } of rowsOf(src, 'jyuyo-infra:kokka')) {
    const g = gk.get(row.kokkaId);
    iso3To2.set(row.iso3, row.kokkaId);
    kokka.push(fact('Kokka', row.kokkaId, { kokkaId: row.kokkaId, iso3: row.iso3, m49: row.m49, namaeEn: row.namaeEn, unChii: row.unChii, chiikiM49: row.chiikiM49, gaikaTaisho: !!g, tsukaCodes: g ? (g.row.tsukaCodes as string[]).join(',') : null, chiikiShutaiId: g?.row.chiikiShutaiId ?? null, genCid: cid, jotai: 'observed' }));
    for (const t of (g?.row.tsukaCodes as string[] | undefined) ?? []) kokkaTsuka.push(fact('KokkaTsuka', `${row.kokkaId}:${t}`, { kokkaId: row.kokkaId, tsukaCode: t, genCid: g!.cid, jotai: 'observed' }));
  }
  for (const id of gk.keys()) if (!kokka.some((f) => f.kokkaId === id)) throw new Error(`sekai: gaika-junbi state ${id} is not a jyuyo-infra Kokka`);
  const gaikaStates = [...gk.keys()].sort();

  // Office records exactly as stored, and the 195 x 5 office slots derived from them.
  const kiroku: Fact[] = [];
  const un = rowsOf(src, 'koshoku:un-protocol'), cia = rowsOf(src, 'koshoku:cia-world-leaders'), wb = rowsOf(src, 'koshoku:wbg-governors');
  un.forEach(({ row, cid }, n) => kiroku.push(fact('KoshokuKiroku', `un:${row.kokkaId}:${row.koshoku}:${row.junban}:${n}`, { kirokuId: `un:${row.kokkaId}:${row.koshoku}:${row.junban}:${n}`, kokkaId: row.kokkaId, koshoku: row.koshoku, namae: row.namae, shokumei: row.shokumei, junban: Number(row.junban) || null, ninmeiBi: row.ninmeiBi, chuki: row.chuki, genten: 'un-protocol', risutoBi: listDates.unProtocol, genCid: cid, jotai: 'observed' })));
  cia.forEach(({ row, cid }, n) => kiroku.push(fact('KoshokuKiroku', `cia:${row.kokkaId}:${row.koshoku}:${n}`, { kirokuId: `cia:${row.kokkaId}:${row.koshoku}:${n}`, kokkaId: row.kokkaId, koshoku: row.koshoku, namae: row.namae, shokumei: row.shokumei, kijunBi: row.kijunBi, genten: 'cia-world-leaders', genCid: cid, jotai: 'observed' })));
  wb.forEach(({ row, cid }, n) => kiroku.push(fact('KoshokuKiroku', `wbg:${row.kokkaId}:${row.yaku}:${n}`, { kirokuId: `wbg:${row.kokkaId}:${row.yaku}:${n}`, kokkaId: row.kokkaId, koshoku: 'wbg-governor', yaku: row.yaku, namae: row.namae, shokumei: row.shokumei, kikan: row.kikan, genten: 'wbg-governors', risutoBi: listDates.wbgGovernors, genCid: cid, jotai: 'observed' })));
  const waku: Fact[] = [];
  for (const k of gaikaStates) for (const office of OFFICES) {
    const genten = OFFICE_SOURCE[office];
    const hits = (genten === 'un-protocol' ? un : cia).filter((x) => x.row.kokkaId === k && x.row.koshoku === office).sort((a, c) => Number(a.row.junban ?? 0) - Number(c.row.junban ?? 0));
    const key = `${k}:${office}`;
    const named = hits.filter((x) => String(x.row.namae ?? '').trim());
    const risutoBi = genten === 'un-protocol' ? listDates.unProtocol : null;
    waku.push(fact('KoshokuWaku', key, named.length
      ? { wakuId: key, kokkaId: k, koshoku: office, namae: named.map((x) => x.row.namae).join(' / '), shokumei: named.map((x) => x.row.shokumei).join(' / '), genten, kijunBi: named[0].row.ninmeiBi || named[0].row.kijunBi || null, risutoBi, ninzu: named.length, genCid: named[0].cid, jotai: 'observed' }
      : { wakuId: key, kokkaId: k, koshoku: office, genten, risutoBi, ninzu: 0, riyu: hits.length ? `name-blank-in-${genten}-list` : `not-in-${genten}-list`, genCid: (hits[0]?.cid ?? one(src, `koshoku:${genten}`)[0].cid), jotai: 'not-observed' }));
  }
  const shogo = rowsOf(src, 'koshoku:curated-match').map(({ row, cid }) => {
    const [, slot, namae, kaishiBi] = String(row.key).split('|');
    const [, kk, ...office] = slot.split(':');
    return fact('KoshokuShogo', row.key, { shogoKey: row.key, kokkaId: kk === 'chiiki' ? null : kk, koshoku: kk === 'chiiki' ? `chiiki:${office.join(':')}` : office.join(':'), namae, kaishiBi, sourceUrl: row.source, matched: !!row.matched, genCid: cid, jotai: row.matched ? 'observed' : 'conflict' });
  });
  const peji = rowsOf(src, 'koshoku:office-pages').map(({ row, cid }) => fact('KoshokuPeji', row.source, { sourceUrl: row.source, status: row.status, httpStatus: row.httpStatus ?? null, sha256: row.sha256 ?? null, genCid: cid, jotai: row.status === 'reachable' ? 'observed' : 'not-observed' }));

  // Reserves: pivot (holder, date) over the IMF series; keep every published value as text.
  const holderKokka = (h: string) => iso3To2.get(h) ?? null;
  const pivot = (keys: string[], type: 'JunbiGetsuji' | 'JunbiNenji') => {
    const cells = new Map<string, Record<string, any>>();
    for (const key of keys) for (const { row, cid } of rowsOf(src, key)) {
      const col = Object.entries({ ...IMF_SERIES, ...WB_SERIES }).find(([, code]) => code === row.series)?.[0];
      if (!col) throw new Error(`sekai: unknown reserves series ${row.series}`);
      const id = `${row.holder}:${row.jiten}`;
      const c = cells.get(id) ?? { holder: row.holder, jiten: row.jiten, cids: new Set<string>() };
      if (c[col] !== undefined) throw new Error(`sekai: duplicate observation ${row.holder} ${row.series} ${row.jiten}`);
      c[col] = String(row.value); c.cids.add(cid); cells.set(id, c);
    }
    const byHolder = new Map<string, Fact[]>();
    const cols = type === 'JunbiNenji' ? [...Object.keys(IMF_SERIES), ...Object.keys(WB_SERIES)] : Object.keys(IMF_SERIES);
    for (const [id, c] of [...cells].sort(([a], [d]) => (a < d ? -1 : a > d ? 1 : 0))) {
      const missing = cols.filter((k) => c[k] === undefined);
      const props: Record<string, unknown> = { holder: c.holder, kokkaId: holderKokka(c.holder), jiten: c.jiten, kijunBi: type === 'JunbiNenji' ? yearEnd(c.jiten) : dateOfMonth(c.jiten), ketsuraku: missing.length ? missing.map((k) => ({ ...IMF_SERIES, ...WB_SERIES } as Record<string, string>)[k]).join(',') : null };
      for (const k of cols) props[k] = c[k] ?? null;
      const f = fact(type, id, props);
      SERIES_GEN.set(f, [...c.cids].sort());
      (byHolder.get(c.holder) ?? byHolder.set(c.holder, []).get(c.holder)!).push(f);
    }
    return byHolder;
  };
  const getsuji = pivot(['gaika-junbi:il-monthly'], 'JunbiGetsuji');
  const nenji = pivot(['gaika-junbi:il-annual', 'gaika-junbi:wb-annual'], 'JunbiNenji');

  const cofer = rowsOf(src, 'gaika-junbi:cofer').map(({ row, cid }) => fact('CoferKosei', `${row.gun}:${row.transformation}:${row.currency}:${row.jiten}`, { coferId: `${row.gun}:${row.transformation}:${row.currency}:${row.jiten}`, gun: row.gun, transformation: row.transformation, currency: row.currency, jiten: row.jiten, value: String(row.value), genCid: cid, jotai: 'observed' }));

  // Rates.
  const chukan = rowsOf(src, 'tsuka-kawase:chukan').map(({ row, cid }) => {
    const ok = row.hantei === 'ok';
    return fact('ChukanRate', `${row.motoTsuka}${row.sakiTsuka}`, { chukanId: row.chukanId, motoTsuka: row.motoTsuka, sakiTsuka: row.sakiTsuka, rate: ok ? row.rate : null, dokuritsuSu: row.dokuritsuSu, groups: (row.groups as string[]).join(',') || null, kairiBps: ok ? row.kairiBps : null, hantei: row.hantei, keisanAt: row.keisanAt, riyu: ok ? null : row.hantei, genCid: cid, jotai: ok ? 'observed' : 'not-observed' });
  });
  const kansokuRate = rowsOf(src, 'tsuka-kawase:kansoku').map(({ row, cid }) => fact('RateKansoku', row.kansokuId, { kansokuId: row.kansokuId, rateGenId: row.rateGenId, motoTsuka: row.motoTsuka, sakiTsuka: row.sakiTsuka, rate: row.rate, kansokuAt: row.kansokuAt, genCid: cid, jotai: 'observed' }));

  // Probes, registries, coverage.
  const probes: Fact[] = [];
  const probeById = new Map<string, Record<string, any>>();
  for (const collector of ['gaika-junbi', 'koshoku', 'jyuyo-infra']) for (const { row, cid } of rowsOf(src, `${collector}:probes`)) {
    const pid = `${collector}:${row.id}:${row.url ?? row.source}`;
    if (collector === 'jyuyo-infra') probeById.set(`${row.kind}:${row.url}`, row);
    probes.push(fact('ShushuProbe', pid, { probeId: pid, collector, kind: row.kind ?? null, refId: row.id, url: row.url ?? row.source, host: row.host ?? null, status: typeof row.status === 'number' ? row.status : null, contentType: row.contentType ?? null, lastModified: row.lastModified ?? null, outcome: row.outcome, genCid: cid, jotai: row.outcome === 'reachable' ? 'observed' : 'not-observed' }));
  }
  // CIA World Leaders page fetch log: one row per state page (ok / missing) with the page's as-of date.
  for (const { row, cid } of rowsOf(src, 'koshoku:cia-pages')) {
    const pid = `koshoku:cia-page:${row.kokkaId}`;
    probes.push(fact('ShushuProbe', pid, { probeId: pid, collector: 'koshoku', kind: 'cia-world-leaders-page', refId: row.slug, kokkaId: row.kokkaId, kijunBi: row.kijunBi ?? null, outcome: row.status, genCid: cid, jotai: row.status === 'ok' ? 'observed' : 'not-observed' }));
  }
  const moura = rowsOf(src, 'jyuyo-infra:moura').map(({ row, cid }) => fact('Moura', row.sokuteiId, { sokuteiId: row.sokuteiId, jiku: row.jiku, bunshi: row.bunshi, bunbo: row.bunbo, michi: row.michi, bunboGen: row.bunboGen, genCid: cid, jotai: 'observed' }));
  const ci = ext.KokkaCiRegistry.map((p) => {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) props[camel(k)] = flat(v);
    return fact('KokkaCiRegistry', String(p['registry-id']), { ...props, genCid: 'kotoba:jyuyo-infra', jotai: String(p['kakunin-jotai'] ?? 'hypothesis') === 'observed' ? 'observed' : 'not-observed' });
  });
  const seisai = ext.SeisaiKankei.map((p) => {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) props[camel(k)] = flat(v);
    const pr = probeById.get(`SeisaiKankei:${p['shushu-url']}`);
    return fact('SeisaiKankei', String(p['kankei-id']), { ...props, kakuninOutcome: pr?.outcome ?? 'not-probed', kakuninStatus: typeof pr?.status === 'number' ? pr.status : null, genCid: 'kotoba:jyuyo-infra', jotai: pr?.outcome === 'reachable' ? 'observed' : 'not-observed' });
  });
  const screen = kokka.map((k) => {
    const id = k.kokkaId as string;
    return fact('KokkaScreen', id, { kokkaId: id, screenCollection: 'allowed', screenDistribution: 'deny-by-default', haifuKyokaId: null, riyu: 'no-owner-clearance-recorded', kisokuIds: 'no-direct-revenue,screen-distribution,screen-collection', seisaiTaishoSu: seisai.filter((x) => x.taisho === id).length, seisaiHakkoSu: seisai.filter((x) => x.hakkosha === id).length, directRevenue: false, genCid: 'kotoba:jyuyo-infra', jotai: 'derived' });
  });
  return {
    bySnapshot: { kokka: [...kokka, ...kokkaTsuka, ...waku, ...chukan, ...seisai, ...screen], koshoku: [...kokka, ...kiroku, ...shogo, ...peji], kansoku: [...ci, ...probes, ...moura, ...kansokuRate], cofer },
    seriesHolders: { getsuji, nenji },
    sourceRowCounts: counts,
  };
}

/** Latest published total reserves per holder, with the snapshot that has its series. NULL + riyu when none. */
export function junbiSaishin(world: WorldFacts, shardOf: { getsuji: Map<string, string>; nenji: Map<string, string> }, basis: Record<string, string>, kokka: Fact[]): Fact[] {
  const out: Fact[] = [];
  const latest = (rows: Fact[] | undefined, col: string) => (rows ?? []).filter((r) => r[col] !== null).reduce<Fact | null>((a, r) => (!a || String(r.jiten) > String(a.jiten) ? r : a), null);
  const iso3 = new Map(kokka.filter((k) => k.gaikaTaisho).map((k) => [k.iso3 as string, k]));
  const holders = new Set<string>([...iso3.keys(), ...Object.keys(REGIONAL_HOLDERS)]);
  for (const h of [...holders].sort()) {
    const g = latest(world.seriesHolders.getsuji.get(h), 'trgmv');
    const gen = (f: Fact | null) => (f ? SERIES_GEN.get(f) ?? [] : []);
    const n = latest(world.seriesHolders.nenji.get(h), 'trgmv');
    const w = latest(world.seriesHolders.nenji.get(h), 'wbTotal');
    const k = iso3.get(h);
    const regional = k?.chiikiShutaiId ? `pooled-at-${k.chiikiShutaiId}` : null;
    const riyu = g || n || w ? null : regional ?? (world.seriesHolders.getsuji.has(h) || world.seriesHolders.nenji.has(h) ? 'no-total-reserves-series-published' : 'not-in-imf-il-or-world-bank');
    const asOf = [g?.kijunBi, n?.kijunBi, w?.kijunBi].filter(Boolean).sort().at(-1) ?? null;
    out.push(fact('JunbiSaishin', h, { holder: h, kokkaId: (k?.kokkaId as string) ?? null, chiikiShutaiId: REGIONAL_HOLDERS[h] ?? (k?.chiikiShutaiId as string) ?? null, getsujiJiten: g?.jiten ?? null, getsujiTrgmv: g?.trgmv ?? null, nenjiJiten: n?.jiten ?? null, nenjiTrgmv: n?.trgmv ?? null, wbJiten: w?.jiten ?? null, wbTotal: w?.wbTotal ?? null, kijunBi: asOf, riyu, getsujiSnapshot: shardOf.getsuji.has(h) ? basis[shardOf.getsuji.get(h)!] : null, nenjiSnapshot: shardOf.nenji.has(h) ? basis[shardOf.nenji.get(h)!] : null, genCid: [...new Set([...gen(g), ...gen(n), ...gen(w)])].sort().join(',') || null, jotai: riyu ? 'not-observed' : 'observed' }));
  }
  return out;
}

/** The B2 blocks each series row was read from (series rows carry no per-row provenance: SekaiShard has it). */
export const SERIES_GEN = new WeakMap<Fact, string[]>();

/** Greedy pack of whole holders into snapshots of at most `maxFacts` facts each (a series never splits). */
export function pack(byHolder: Map<string, Fact[]>, prefix: string, maxFacts: number): Record<string, Fact[]> {
  const out: Record<string, Fact[]> = {};
  let n = 0, cur: Fact[] = [];
  const flush = () => { if (cur.length) out[`${prefix}-${String(n++).padStart(2, '0')}`] = cur; cur = []; };
  for (const h of [...byHolder.keys()].sort()) {
    const rows = byHolder.get(h)!;
    if (rows.length > maxFacts) throw new Error(`sekai: holder ${h} has ${rows.length} rows, over ${maxFacts}`);
    if (cur.length + rows.length > maxFacts) flush();
    cur.push(...rows);
  }
  flush();
  return out;
}

// ── Snapshot ─────────────────────────────────────────────────────────────────

/** Build and verify one snapshot under the public Worker limits (WORKER_SNAPSHOT_LIMITS). */
export function buildSnapshot(facts: Fact[], id: string): { basisCid: string; carBytes: Uint8Array; stats: any } {
  const seen = new Set<string>();
  for (const f of facts) { if (seen.has(f.id)) throw new Error(`sekai: duplicate fact id ${f.id}`); seen.add(f.id); }
  const types = [...new Set(facts.map(typeOf))];
  const defs = OBJECT_TYPES.filter((o) => types.includes(o.id));
  const snap = buildOntologySnapshot({
    id, includeDefaults: false, baseIri: BASE_IRI,
    objectTypes: defs.map((o) => ({ id: o.id, name: o.name, key: ['id'], titleProperty: o.titleProperty, attributes: { ...o.attributes } })),
    connectors: defs.map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `sekai ${o.id}`, objectType: o.id, status: 'implemented' })),
    facts,
  }, { limits: WORKER_SNAPSHOT_LIMITS });
  verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  return { basisCid: snap.basisCid, carBytes: snap.carBytes, stats: snap.stats };
}

// ── Checksums (shard rows vs SQL rows) ───────────────────────────────────────

/** Order-independent checksum over tuples: sha256 of the sorted JSON lines. */
export function tupleChecksum(tuples: unknown[][]): { count: number; sha256: string } {
  const lines = tuples.map((t) => JSON.stringify(t)).sort();
  return { count: lines.length, sha256: crypto.createHash('sha256').update(lines.join('\n')).digest('hex') };
}

/** The source observations as (holder, series, jiten, value) tuples, straight from the B2 shards. */
export function sourceSeriesTuples(src: SourceRows, keys: string[]): unknown[][] {
  return keys.flatMap((k) => (src.roles[k] ?? []).flatMap((sh) => sh.rows.map((r) => [r.holder, r.series, r.jiten, String(r.value)])));
}

/** Unpivot SQL rows of JunbiGetsuji / JunbiNenji back to (holder, series, jiten, value) tuples. */
export function unpivotSeries(rows: Record<string, unknown>[]): unknown[][] {
  const codes: Record<string, string> = { ...IMF_SERIES, ...WB_SERIES };
  const out: unknown[][] = [];
  for (const r of rows) for (const [col, code] of Object.entries(codes)) if (r[col] !== null && r[col] !== undefined) out.push([r.holder, code, r.jiten, String(r[col])]);
  return out;
}

// ── Local store ──────────────────────────────────────────────────────────────

export interface Manifest { schema: string; at: string; prev: string | null; sources: string; snapshots: Record<string, string>; counts: Record<string, number>; published: { url: string; at: string } | null }

export function defaultStoreDir(): string {
  return process.env.YATAVERSE_SEKAI_DIR ?? path.join(os.homedir(), '.local/share/yataverse/sekai');
}
function plain(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'bigint') return Number(v);
  return v;
}
export class SekaiStore {
  readonly dir: string;
  constructor(dir = defaultStoreDir()) { this.dir = dir; }
  carPath(cid: string) { return path.join(this.dir, 'cars', `${cid}.car`); }
  putCar(cid: string, bytes: Uint8Array) {
    fs.mkdirSync(path.join(this.dir, 'cars'), { recursive: true, mode: 0o700 });
    const p = this.carPath(cid);
    if (!fs.existsSync(p)) { fs.writeFileSync(p + '.tmp', bytes, { mode: 0o600 }); fs.renameSync(p + '.tmp', p); }
  }
  load(cid: string) { return verifyOntologySnapshot(new Uint8Array(fs.readFileSync(this.carPath(cid))), { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: cid }); }
  putManifest(m: Manifest): string {
    const bytes = encodeDagCbor(m);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    fs.mkdirSync(path.join(this.dir, 'blocks'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(this.dir, 'blocks', cid), bytes, { mode: 0o600 });
    fs.writeFileSync(path.join(this.dir, 'HEAD.tmp'), cid + '\n', { mode: 0o600 });
    fs.renameSync(path.join(this.dir, 'HEAD.tmp'), path.join(this.dir, 'HEAD'));
    return cid;
  }
  getManifest(cid: string): Manifest {
    const bytes = mustVerify(cid, new Uint8Array(fs.readFileSync(path.join(this.dir, 'blocks', cid))));
    return plain(decodeDagCbor(bytes).value) as Manifest;
  }
  head(): string | null { try { return fs.readFileSync(path.join(this.dir, 'HEAD'), 'utf8').trim() || null; } catch { return null; } }
}

// ── SQL ──────────────────────────────────────────────────────────────────────

export const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });
export function sekaiSqlLocal(snapshot: ReturnType<typeof verifyOntologySnapshot>, query: string) {
  return executeSql(snapshot, query, { limits: SQL_LIMITS });
}
export async function sekaiSqlLive(cid: string, query: string, opts: { url?: string; fetchImpl?: typeof fetch } = {}) {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(new URL('/ontology/sql', opts.url ?? LIVE_URL), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid, query }), signal: AbortSignal.timeout(90_000) });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(`sekai: live SQL HTTP ${res.status}${body?.error ? ` ${JSON.stringify(body.error)}` : ''}`);
  return body;
}
export function sqlRows(res: any): Record<string, unknown>[] {
  if (Array.isArray(res?.rows) && res.rows.length && Array.isArray(res.rows[0]) && Array.isArray(res.columns)) {
    const cols = res.columns.map((c: any) => (typeof c === 'string' ? c : c.name));
    return res.rows.map((r: unknown[]) => Object.fromEntries(cols.map((c: string, i: number) => [c, r[i]])));
  }
  return res?.rows ?? res?.result?.rows ?? [];
}

// ── Kotoba OaC (kotoba/oac/v1) generated from OBJECT_TYPES ───────────────────

const RANGE: Record<string, string> = { string: ':kotoba/String', long: ':kotoba/I64', double: ':kotoba/F64', boolean: ':kotoba/Bool' };
const kebab = (x: string) => x.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
export function toKotoba(): string {
  const out: string[] = [
    '; kotoba/oac/v1 module for the world ontology in Yataverse Ontology SQL (codex:oac-ontology-sql-world).',
    '; Generated from src/sekai.mts OBJECT_TYPES / LINK_TYPES by `node scripts/sekai.mts kotoba`; do not edit by hand.',
    '; Canonical sources stay in network-awai-apex ontology/domains (gaika-junbi, koshoku, tsuka-kawase, jyuyo-infra);',
    '; this module only describes the SQL tables over their B2 shards, keyed by ISO 3166-1 alpha-2 and an as-of date.',
    '(ontology yataverse.sekai',
    '  (:version 1)',
    '  (:schema-version "kotoba/oac/v1")',
    '  (:status :proposed)',
    '  (:issue "codex:oac-ontology-sql-world")',
    '  (:iri-base "https://yataverse.com/ontology/sekai#")',
    '  (:storage-tier :warm-car)',
    '  (:storage-backend :backblaze-b2-only)',
  ];
  for (const o of OBJECT_TYPES) {
    const ns = `sekai.${kebab(o.id)}`;
    const props = Object.keys(o.attributes);
    out.push('', `  (class :sekai/${o.id}`, `    (:api-name "${o.id}")`, `    (:display-name "${o.name}")`,
      `    (:primary-key :${ns}/id)`, `    (:title-property :${ns}/${kebab(o.titleProperty)})`,
      `    (:required [:${ns}/id])`, `    (:optional [${props.map((p) => `:${ns}/${kebab(p)}`).join(' ')}])`,
      `    (:meaning ${JSON.stringify(o.meaning)}))`);
    out.push(`  (property :${ns}/id (:domain :sekai/${o.id}) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))`);
    for (const p of props) out.push(`  (property :${ns}/${kebab(p)} (:domain :sekai/${o.id}) (:range ${RANGE[o.attributes[p]]}) (:cardinality :zero-or-one))`);
  }
  out.push('');
  for (const lk of LINK_TYPES) out.push(`  (link :sekai/${lk.apiName} (:from :sekai/${lk.source}) (:to :sekai/${lk.target}) (:foreign-key :sekai.${kebab(lk.source)}/${kebab(lk.property)}))`);
  out.push('  )', '');
  return out.join('\n');
}
