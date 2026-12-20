// Canonical world observation data in Yataverse Ontology SQL (codex:oac-ontology-sql-canonical).
//
// Yataverse Ontology SQL snapshots on Backblaze B2 are the source of truth (正本) for the observation DATA of the
// world ontology: reserves, office holders, rates, registries, sanctions relations, travel open data. The class
// and schema definitions stay canonical in network-awai-apex ontology/*.kotoba (OSDK generated); this module never
// defines a class of its own, it only describes the SQL tables over the observation rows.
//
// Every build is an epoch: a DAG-CBOR block `yataverse.sekai.epoch/v1` on B2 that names, per dataset, the SQL
// snapshot CIDs and per table the row count and the sha256 over the sorted rows, the as-of date, and `prev`, the
// epoch before it. Epochs are append-only; a previous epoch stays readable by its CID, which is the rollback path.
// The repository keeps only pointers (ontology/sekai/canonical.json, kotoba-shards.json, hokan.json): CIDs,
// counts and sha256, never the rows themselves. Storage is B2 only, never R2.
import crypto from 'node:crypto';
import { CODEC_DAG_CBOR, cidFor, cidFromBytes } from './cid.mts';
import { encodeDagCbor, decodeDagCbor } from './dag-cbor.mts';
import { fact, fetchBlock, ndjson, tupleChecksum, typeOf, type Fact, type SourcePin } from './sekai.mts';

export const EPOCH_SCHEMA = 'yataverse.sekai.epoch/v1';
export const CANONICAL_SCHEMA = 'yataverse.sekai.canonical/v1';
export const KOTOBA_SHARDS_SCHEMA = 'yataverse.sekai.kotoba-shards/v1';
export const HOKAN_SCHEMA = 'yataverse.sekai.hokan/v1';
export const GAP_REGISTER_SCHEMA = 'yataverse.sekai.gap-register/v1';

const plain = (x: any): any => (x instanceof Map ? Object.fromEntries([...x].map(([k, y]) => [k, plain(y)])) : Array.isArray(x) ? x.map(plain) : typeof x === 'bigint' ? Number(x) : x);
const sha256 = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

// ── NDJSON shards (the rows of SeisaiKankei, KokkaCiRegistry and the gap-closure probes) ──────────────────

/** Deterministic NDJSON: one JSON line per row, in the given order. */
export function ndjsonBytes(rows: Record<string, unknown>[]): Uint8Array {
  return new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
/** A raw (0x55) block CID for NDJSON bytes; its multihash is the sha256 of the bytes. */
export const rawCid = (bytes: Uint8Array) => cidFor(bytes, 0x55);

export interface ShardPointer { cid: string; rows: number; bytes: number; sha256: string }
export const shardPointer = (rows: Record<string, unknown>[]): ShardPointer & { data: Uint8Array } => {
  const data = ndjsonBytes(rows);
  return { cid: rawCid(data), rows: rows.length, bytes: data.length, sha256: sha256(data), data };
};

export interface KotobaShards {
  schema: string;
  /** Where the rows were first imported from (the history of the data; no longer read at build). */
  origin: { repo: string; commit: string; path: string; sha256: string };
  importedAt: string;
  shards: { SeisaiKankei: ShardPointer; KokkaCiRegistry: ShardPointer };
  prev: KotobaShards['shards'] | null;
}

export async function readShard(p: ShardPointer, opts: { url?: string; cacheDir?: string; fetchImpl?: typeof fetch } = {}): Promise<Record<string, any>[]> {
  const bytes = await fetchBlock(p.cid, opts);
  if (sha256(bytes) !== p.sha256) throw new Error(`sekai: shard ${p.cid} sha256 does not match its pointer`);
  const rows = ndjson(bytes);
  if (rows.length !== p.rows) throw new Error(`sekai: shard ${p.cid} has ${rows.length} rows, pointer says ${p.rows}`);
  return rows;
}

// ── travel-collector run ───────────────────────────────────────────────────────────────────────────────

export const TRAVEL_CLASSES: Record<string, { snapshot: string; key: string }> = {
  Kuko: { snapshot: 'travel-kuko', key: 'kukoId' },
  Kokugaisha: { snapshot: 'travel-kokugaisha', key: 'kokugaishaId' },
  Koro: { snapshot: 'travel-koro', key: 'koroId' },
  ShukuhakuBurando: { snapshot: 'travel-shukuhaku', key: 'burandoId' },
  ShukuhakuShisetsu: { snapshot: 'travel-shukuhaku', key: 'shisetsuId' },
  RentacarBurando: { snapshot: 'travel-rentacar', key: 'burandoId' },
  RentacarEigyosho: { snapshot: 'travel-rentacar', key: 'eigyoshoId' },
};

export interface TravelRun { runId: string; classes: Record<string, { cid: string; rows: Record<string, any>[] }[]>; coverage: Record<string, any>[]; manifestCid: string }

const cidOf = (raw: any): string => {
  if (typeof raw === 'string') return raw;
  if (raw instanceof Uint8Array) return cidFromBytes(raw);
  return cidFromBytes(Uint8Array.from(Object.values(raw) as number[]));
};

export async function readTravel(pin: SourcePin, opts: { url?: string; cacheDir?: string; fetchImpl?: typeof fetch } = {}): Promise<TravelRun> {
  const m = plain(decodeDagCbor(await fetchBlock(pin.manifestCid, opts)).value);
  const classes: TravelRun['classes'] = {};
  for (const [cls, c] of Object.entries<any>(m.classes ?? {})) {
    if (!TRAVEL_CLASSES[cls]) throw new Error(`sekai: travel class ${cls} has no ObjectType`);
    classes[cls] = [];
    for (const sh of c.shards) { const cid = cidOf(sh.cid); classes[cls].push({ cid, rows: ndjson(await fetchBlock(cid, opts)) }); }
    const n = classes[cls].reduce((a, x) => a + x.rows.length, 0);
    if (n !== Number(c.count)) throw new Error(`sekai: travel ${cls} has ${n} rows on B2, manifest says ${c.count}`);
  }
  return { runId: String(m.runId), classes, coverage: m.coverage ?? [], manifestCid: pin.manifestCid };
}

/** One travel row as a fact: arrays joined with ',', coordinates kept as printed text, '' and missing as NULL. */
export function travelFact(cls: string, row: Record<string, any>): Fact {
  const key = String(row[TRAVEL_CLASSES[cls].key]);
  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) props[k] = Array.isArray(v) ? (v.length ? v.join(',') : null) : (k === 'ido' || k === 'keido') && typeof v === 'number' ? String(v) : v;
  return fact(cls, key, props);
}

/** The source tuple of a travel row, normalised like travelFact (for the readback checksum). */
export function travelTuple(cls: string, cols: string[], row: Record<string, any>): unknown[] {
  const f = travelFact(cls, row);
  return cols.map((c) => f[c] ?? null);
}

export function travelMoura(run: TravelRun): Fact[] {
  return run.coverage.map((c) => fact('TravelMoura', String(c.kurasuId), {
    mouraId: c.mouraId, kurasuId: c.kurasuId, kensu: c.kensu ?? null, sekaiBosu: c.sekaiBosu ?? null,
    // the manifest stores mouraRitsu in basis points (10000 = 100 %); the receipt prints it as a fraction
    mouraRitsu: c.mouraRitsu ?? null, jotai: c.jotai, joryuKijunJikoku: c.joryuKijunJikoku ?? null, shinsendoFun: c.shinsendoFun ?? null,
  }));
}

// ── Packing by size ────────────────────────────────────────────────────────────────────────────────────

/** Quads a fact adds to a snapshot: its non-null properties plus type, label and key. */
export const quadEstimate = (f: Fact) => Object.entries(f).filter(([k, v]) => v !== null && k !== 'connectorId').length + 2;

/** Consecutive chunks of `facts` (already in key order) under `maxFacts` and `maxQuads`. */
export function packBySize(facts: Fact[], prefix: string, limits: { maxFacts: number; maxQuads: number }): Record<string, Fact[]> {
  const out: Record<string, Fact[]> = {};
  let cur: Fact[] = [], q = 0, n = 0;
  const flush = () => { if (cur.length) out[`${prefix}-${String(n++).padStart(2, '0')}`] = cur; cur = []; q = 0; };
  for (const f of facts) {
    const e = quadEstimate(f);
    if (cur.length && (cur.length + 1 > limits.maxFacts || q + e > limits.maxQuads)) flush();
    cur.push(f); q += e;
  }
  flush();
  return out;
}

// ── Coverage and the gap register ──────────────────────────────────────────────────────────────────────

/** Whole days from an as-of value (YYYY, YYYY-MM, YYYY-MM-DD or ISO) to the epoch date; NULL when unknown. */
export function keikaNissu(kijunBi: unknown, asOf: string): number | null {
  if (typeof kijunBi !== 'string' || !kijunBi) return null;
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(kijunBi);
  if (!m) return null;
  const end = m[3] ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : m[2] ? Date.UTC(+m[1], +m[2], 0) : Date.UTC(+m[1], 11, 31);
  return Math.max(0, Math.floor((Date.parse(`${asOf}T00:00:00Z`) - end) / 86_400_000));
}

export interface HokanRow { probeId: string; mokuteki: string; kagi: string; url: string; host: string; robots: string; status: number | null; contentType: string | null; outcome: string; kansokuAt: string; sha256: string | null; codes?: string[]; day?: string | null }

export interface GapInput {
  asOf: string;
  kokka: Fact[];
  facts: Record<string, Fact[]>;
  series: { getsuji: Map<string, Fact[]>; nenji: Map<string, Fact[]> };
  travel: TravelRun;
  hokan: HokanRow[];
  /** currency -> independent public groups that publish it among the live tsuka-kawase sources */
  rateGroups: Map<string, string[]>;
}

const byType = (facts: Fact[], t: string) => facts.filter((f) => typeOf(f) === t);

/**
 * DatasetMoura (observed / expected per dataset and table) and Kesson (one row per gap) from the facts of one
 * build. Unknown is never zero: an unknown value is counted in `michi`, a value that does not apply (a state whose
 * head of government is printed as "same as head of state") in `gaito`, and neither is counted as observed.
 */
export function mouraKesson(x: GapInput): { moura: Fact[]; kesson: Fact[] } {
  const moura: Fact[] = [], kesson: Fact[] = [];
  const hk = (pred: (h: HokanRow) => boolean) => x.hokan.filter(pred);
  const hkSummary = (rows: HokanRow[]) => rows.length ? rows.map((h) => `${h.host}:${h.outcome}`).join(';') : null;
  const m = (dataset: string, hyo: string, jiku: string, kansoku: number, kitai: number, michi: number, gaito: number, kijunBi: string | null, genten: string, snapshot: string) =>
    moura.push(fact('DatasetMoura', `${dataset}:${hyo}:${jiku}`, { mouraId: `${dataset}:${hyo}:${jiku}`, dataset, hyo, jiku, kansoku, kitai, michi, gaito, kijunBi, keikaNissu: keikaNissu(kijunBi, x.asOf), genten, snapshot }));
  const k = (dataset: string, hyo: string, kagi: string, p: { kokkaId?: string | null; kessonCode: string; riyu: string; genten: string; kijunBi?: string | null; hokanKekka?: string | null; hokanUrl?: string | null; jotai?: string }) =>
    kesson.push(fact('Kesson', `${dataset}:${hyo}:${kagi}`, { kessonId: `${dataset}:${hyo}:${kagi}`, dataset, hyo, kagi, kokkaId: p.kokkaId ?? null, kessonCode: p.kessonCode, riyu: p.riyu, genten: p.genten, kijunBi: p.kijunBi ?? null, keikaNissu: keikaNissu(p.kijunBi ?? null, x.asOf), hokanKekka: p.hokanKekka ?? null, hokanUrl: p.hokanUrl ?? null, jotai: p.jotai ?? 'open' }));
  const maxDate = (vals: unknown[]) => (vals.filter((v): v is string => typeof v === 'string' && !!v).sort().at(-1) ?? null);

  // gaika-junbi: latest total reserves per holder (195 states + 4 regional holders).
  const saishin = byType(x.facts.kokka, 'JunbiSaishin');
  const obs = saishin.filter((f) => !f.riyu);
  const pooled = saishin.filter((f) => String(f.riyu ?? '').startsWith('pooled-at-'));
  m('gaika-junbi', 'JunbiSaishin', 'total-reserves-latest', obs.length, saishin.length, saishin.length - obs.length - pooled.length, pooled.length, maxDate(obs.map((f) => f.kijunBi)), 'imf-il+world-bank-wdi', 'kokka');
  for (const f of saishin) {
    if (!f.riyu) {
      const d = keikaNissu(f.kijunBi, x.asOf);
      if (d !== null && d > 730) k('gaika-junbi', 'JunbiSaishin', String(f.holder), { kokkaId: f.kokkaId as string, kessonCode: 'stale-over-2-years', riyu: `latest published total reserves are as of ${f.kijunBi}`, genten: 'imf-il+world-bank-wdi', kijunBi: f.kijunBi as string, hokanKekka: f.holder === 'CUB' ? hkSummary(hk((h) => h.kagi === 'CU')) : null, hokanUrl: f.holder === 'CUB' ? 'https://www.bc.gob.cu/' : null });
      continue;
    }
    const r = String(f.riyu);
    if (r.startsWith('pooled-at-')) k('gaika-junbi', 'JunbiSaishin', String(f.holder), { kokkaId: f.kokkaId as string, kessonCode: 'structural-pooled', riyu: `reserves are held pooled at ${r.slice('pooled-at-'.length)}; no per-state total is published`, genten: 'imf-il+world-bank-wdi', hokanKekka: hkSummary(hk((h) => h.kagi === 'chiiki:bceao')), hokanUrl: 'https://www.bceao.int/' });
    else k('gaika-junbi', 'JunbiSaishin', String(f.holder), { kokkaId: f.kokkaId as string, kessonCode: 'source-absent', riyu: r, genten: 'imf-il+world-bank-wdi', hokanKekka: hkSummary(hk((h) => h.kagi === 'imf')), hokanUrl: 'https://www.imf.org/en/Data' });
  }
  const states = x.kokka.filter((f) => f.gaikaTaisho);
  const withAnnual = states.filter((s) => (x.series.nenji.get(String(s.iso3)) ?? []).some((r) => r.trgmv !== null || r.wbTotal !== null)).length;
  m('gaika-junbi', 'JunbiNenji', 'states-with-annual-total', withAnnual, states.length, states.length - withAnnual, 0, null, 'imf-il+world-bank-wdi', 'junbi-nenji');
  const withMonthly = states.filter((s) => (x.series.getsuji.get(String(s.iso3)) ?? []).some((r) => r.trgmv !== null)).length;
  m('gaika-junbi', 'JunbiGetsuji', 'states-with-monthly-total', withMonthly, states.length, states.length - withMonthly, 0, null, 'imf-il', 'junbi-getsuji');

  // koshoku: 195 states x 5 offices.
  const waku = byType(x.facts.kokka, 'KoshokuWaku');
  for (const office of [...new Set(waku.map((w) => String(w.koshoku)))].sort()) {
    const ws = waku.filter((w) => w.koshoku === office);
    const o = ws.filter((w) => w.jotai === 'observed'), st = ws.filter((w) => w.jotai === 'structural');
    m('koshoku', 'KoshokuWaku', office, o.length, ws.length, ws.length - o.length - st.length, st.length, maxDate(o.map((w) => w.risutoBi ?? w.kijunBi)), [...new Set(ws.map((w) => w.genten))].sort().join('+'), 'kokka');
  }
  const imfGov = hk((h) => h.kagi === 'imf-governors');
  for (const w of waku.filter((w) => w.jotai === 'not-observed')) {
    const fmCb = w.koshoku === 'finance-minister' || w.koshoku === 'central-bank-governor';
    k('koshoku', 'KoshokuWaku', String(w.wakuId), {
      kokkaId: w.kokkaId as string, kessonCode: fmCb ? 'office-not-named-by-source' : 'name-not-printed', riyu: String(w.riyu), genten: String(w.genten),
      kijunBi: (w.risutoBi as string) ?? null,
      hokanKekka: fmCb ? `${hkSummary(imfGov) ?? 'imf-governors:not-probed'} (the IMF Board of Governors page names no office title per member)` : null,
      hokanUrl: fmCb ? 'https://www.imf.org/en/About/executive-board/members-quotas' : null,
    });
  }
  // careers: curated official biographies (KoshokuShogo kr| rows) per observed office holder.
  const shogo = byType(x.facts.koshoku ?? [], 'KoshokuShogo');
  const withCareer = new Set(shogo.filter((s) => String(s.shogoKey).startsWith('kr|') && s.matched).map((s) => `${s.kokkaId}:${s.koshoku}`));
  const holders = waku.filter((w) => w.jotai === 'observed' && (w.koshoku === 'finance-minister' || w.koshoku === 'central-bank-governor'));
  m('koshoku', 'Keireki', 'fm-cbg-holders-with-career', holders.filter((w) => withCareer.has(String(w.wakuId))).length, holders.length, holders.filter((w) => !withCareer.has(String(w.wakuId))).length, 0, null, 'office-own-page', 'koshoku');
  for (const w of holders.filter((w) => !withCareer.has(String(w.wakuId))))
    k('koshoku', 'Keireki', String(w.wakuId), { kokkaId: w.kokkaId as string, kessonCode: 'curation-required', riyu: 'no official biography has been read and matched for this holder; every biography is a different official page', genten: 'office-own-page' });

  // tsuka-kawase: USD mid-rates.
  const chukan = byType(x.facts.kokka, 'ChukanRate');
  const ok = chukan.filter((c) => c.hantei === 'ok');
  m('tsuka-kawase', 'ChukanRate', 'usd-mid-rate', ok.length, chukan.length, chukan.length - ok.length, 0, maxDate(ok.map((c) => c.keisanAt)), 'ecb+boc+nbp+cnb+norges-bank', 'kokka');
  const extra = new Map<string, string[]>();
  // a probed table can give USD->X only when it publishes both legs
  for (const h of x.hokan.filter((h) => h.mokuteki === 'fx-rates' && h.outcome === 'reachable' && (h.codes ?? []).includes('USD'))) for (const c of h.codes ?? []) if (!(x.rateGroups.get(c) ?? []).includes(h.kagi)) extra.set(c, [...(extra.get(c) ?? []), h.kagi]);
  for (const c of chukan.filter((c) => c.hantei !== 'ok')) {
    const code = String(c.sakiTsuka);
    const have = x.rateGroups.get(code) ?? [];
    const more = extra.get(code) ?? [];
    const reach = new Set([...have, ...more]).size;
    k('tsuka-kawase', 'ChukanRate', `USD${code}`, {
      kessonCode: c.hantei === 'stale' ? 'stale-source' : c.hantei === 'kairi' ? 'groups-disagree' : have.length === 0 ? 'source-absent' : 'fewer-than-3-groups',
      riyu: `${c.hantei}: ${have.length} independent group(s) publish ${code} (${have.join(',') || 'none'})`, genten: 'tsuka-kawase', kijunBi: c.keisanAt as string,
      hokanKekka: more.length ? `published also by ${more.join(',')}: ${reach} group(s) with them${reach >= 3 ? ' (closable once added as RateGen sources)' : ''}` : `not published by ${x.hokan.filter((h) => h.mokuteki === 'fx-rates').map((h) => h.kagi).join(',') || 'any probed source'}`,
      hokanUrl: more.length ? x.hokan.find((h) => h.kagi === more[0])?.url ?? null : null,
    });
  }

  // jyuyo-infra / ci-registry: a national CI authority for each of the 193 UN members.
  const members = x.kokka.filter((f) => f.unChii === 'member');
  const reg = new Map(byType(x.facts['ci-registry'], 'KokkaCiRegistry').map((r) => [String(r.kokkaId), r]));
  const named = members.filter((s) => reg.get(String(s.kokkaId))?.kankatsuKikan);
  const observed = named.filter((s) => reg.get(String(s.kokkaId))!.kakuninJotai === 'observed');
  m('ci-registry', 'KokkaCiRegistry', 'un-member-authority', named.length, members.length, members.length - named.length, 0, maxDate(observed.map((s) => reg.get(String(s.kokkaId))!.kakuninBi)), 'jyuyo-infra', 'ci-registry');
  m('ci-registry', 'KokkaCiRegistry', 'un-member-authority-observed', observed.length, members.length, members.length - observed.length, 0, null, 'jyuyo-infra', 'ci-registry');
  const probes = byType(x.facts.kansoku, 'ShushuProbe').filter((p) => p.collector === 'jyuyo-infra' && p.kind === 'KokkaCiRegistry');
  for (const s of members) {
    const id = String(s.kokkaId), r = reg.get(id);
    if (r?.kankatsuKikan && r.kakuninJotai === 'observed') continue;
    const pr = probes.filter((p) => String(p.refId).startsWith(`ci:${id}:`));
    const outcomes = [...new Set(pr.map((p) => String(p.outcome)))].sort();
    const code = !r ? 'authority-not-identified' : !r.kankatsuKikan ? 'authority-not-named' : outcomes.includes('robots-disallowed') ? 'robots-disallowed' : outcomes.some((o) => o.startsWith('unreachable') || o === 'error') ? 'unreachable' : outcomes.includes('blocked-by-host') ? 'blocked-by-host' : 'not-confirmed-on-official-page';
    k('ci-registry', 'KokkaCiRegistry', id, { kokkaId: id, kessonCode: code, riyu: !r ? 'no national critical-infrastructure authority identified in jyuyo-infra waves 1-6' : `kakuninJotai ${r.kakuninJotai}; probe outcomes ${outcomes.join(',') || 'none'}`, genten: 'jyuyo-infra', kijunBi: (r?.kakuninBi as string) ?? null, hokanKekka: pr.length ? pr.map((p) => `${p.host}:${p.outcome}`).join(';') : null, hokanUrl: (pr[0]?.url as string) ?? null });
  }

  // seisai: sanctions relations; the stance paraphrases wait for the owner's review and are not edited here.
  const seisai = byType(x.facts.seisai, 'SeisaiKankei');
  const reach = seisai.filter((s) => s.kakuninOutcome === 'reachable');
  m('seisai', 'SeisaiKankei', 'official-source-reachable', reach.length, seisai.length, seisai.length - reach.length, 0, null, 'jyuyo-infra', 'seisai');
  const reviewed = seisai.filter((s) => s.tachibaKakunin && s.tachibaKakunin !== 'unreviewed');
  m('seisai', 'SeisaiKankei', 'stance-reviewed-by-owner', reviewed.length, seisai.length, seisai.length - reviewed.length, 0, null, 'owner-review', 'seisai');
  for (const s of seisai.filter((s) => s.kakuninOutcome !== 'reachable')) k('seisai', 'SeisaiKankei', String(s.kankeiId), { kokkaId: s.taisho as string, kessonCode: String(s.kakuninOutcome), riyu: `official source ${s.shushuUrl} answered ${s.kakuninOutcome}${s.kakuninStatus ? ` (HTTP ${s.kakuninStatus})` : ''}; not routed around`, genten: 'jyuyo-infra', hokanUrl: s.shushuUrl as string });
  k('seisai', 'SeisaiKankei', 'stance-review', { kessonCode: 'owner-review-required', riyu: `${seisai.length - reviewed.length} stance paraphrases are unreviewed; only the owner reviews them (not edited here)`, genten: 'owner-review', jotai: 'owner-only' });

  // travel: per class as the run manifest states it.
  for (const c of x.travel.coverage) {
    const kensu = Number(c.kensu ?? 0), bosu = c.sekaiBosu === null || c.sekaiBosu === undefined ? null : Number(c.sekaiBosu);
    // a class no open source publishes has no known world denominator: expected and unknown stay NULL, not 0
    m('travel', String(c.kurasuId), 'class-rows', kensu, bosu as number, (bosu === null ? null : Math.max(0, bosu - kensu)) as number, 0, c.joryuKijunJikoku ?? null, 'travel-collector', TRAVEL_CLASSES[c.kurasuId]?.snapshot ?? 'travel');
    if (c.jotai !== 'collected' && c.jotai !== 'codebook') k('travel', String(c.kurasuId), 'class', { kessonCode: String(c.jotai), riyu: c.jotai === 'no-open-source' ? 'no open public source publishes this class (fares, rates and timetables are commercial)' : c.jotai === 'partial' ? `upstream as of ${c.joryuKijunJikoku}` : String(c.jotai), genten: 'travel-collector', kijunBi: c.joryuKijunJikoku ?? null });
  }
  return { moura, kesson };
}

// ── Epoch (append-only, CID-addressed) ─────────────────────────────────────────────────────────────────

export interface TableSum { count: number; sha256: string; snapshots: string[] }
export interface Epoch {
  schema: string;
  asOf: string;
  at: string;
  prev: string | null;
  /** Class and schema definitions: canonical in apex ontology/*.kotoba at this commit (never in this epoch). */
  classes: { repo: string; commit: string };
  sources: { sha256: string; manifests: Record<string, string>; travel: string; kotobaShards: Record<string, string>; hokan: string | null };
  datasets: Record<string, { snapshots: Record<string, string> }>;
  tables: Record<string, TableSum>;
  readback: { allMatch: boolean; live: boolean; at: string };
  guards: { storageBackend: 'backblaze-b2'; r2Used: false };
}

export function encodeEpoch(e: Epoch): { cid: string; bytes: Uint8Array } {
  const bytes = encodeDagCbor(e as unknown as Record<string, unknown>);
  return { cid: cidFor(bytes, CODEC_DAG_CBOR), bytes };
}
export const decodeEpoch = (bytes: Uint8Array): Epoch => plain(decodeDagCbor(bytes).value) as Epoch;

export interface Canonical {
  schema: string;
  head: string;
  asOf: string;
  at: string;
  /** Newest first. Every epoch stays readable at https://yataverse.com/ipfs/<epoch> (rollback). */
  history: { epoch: string; asOf: string; at: string; prev: string | null }[];
  datasets: Record<string, { snapshots: number; tables: Record<string, { count: number; sha256: string }> }>;
}

export function canonicalPointer(prev: Canonical | null, epochCid: string, e: Epoch, datasetsOf: (table: string) => string): Canonical {
  const datasets: Canonical['datasets'] = {};
  for (const [name, d] of Object.entries(e.datasets)) datasets[name] = { snapshots: Object.keys(d.snapshots).length, tables: {} };
  for (const [t, s] of Object.entries(e.tables)) (datasets[datasetsOf(t)] ??= { snapshots: 0, tables: {} }).tables[t] = { count: s.count, sha256: s.sha256 };
  const entry = { epoch: epochCid, asOf: e.asOf, at: e.at, prev: e.prev };
  const history = [entry, ...(prev?.history ?? []).filter((h) => h.epoch !== epochCid)];
  return { schema: CANONICAL_SCHEMA, head: epochCid, asOf: e.asOf, at: e.at, history, datasets };
}

export { tupleChecksum };
