// World airlines in Yataverse Ontology SQL (codex:koku-sekai-ontology-sql, item 1231). Extends the JAL
// dataset of #427 (src/jal-zentai.mts) to ANA, the other Japanese carriers and every airline with an
// IATA or ICAO designator.
//
// Same pattern as src/ribo-jal.mts: ObjectTypes as code, every declared property present on every fact,
// facts pinned as yataverse.ontology.snapshot/v1 CARs, stored on the Yataverse bytes plane (Backblaze B2
// behind https://yataverse.com, never R2) and queried read-only at POST /ontology/sql {cid, query}.
// The public Worker caps a snapshot at 8 MiB, 10,000 facts and 50,000 quads, so the data is sharded:
//   jp       Japanese carriers in depth: fleet, hubs, routes, cabins, loyalty, co-brand cards, 約款, financials
//   kisei    regulations (EU261, Montreal 1999, 14 CFR 250/254/259/260, 航空法), 運送約款, which rule governs what, EU Air Safety List
//   domei    the three alliances, their members, and airline loyalty programs worldwide
//   jp-koro  routes of the Japanese carriers (OpenFlights, 2014)
//   zaimu    public financial figures (Wikidata, SEC 10-K, Wikipedia)
//   r-<XX>   the registry by region (AS EU NA SA AF OC XX): airline, codes, hubs, alliance, parent
// Each shard carries copies of the rows its links point to, so every link resolves inside one snapshot.
//
// Keys are shared with #427 and the travel collector: Kokugaisha `kokugaisha:<ICAO|IATA>`, Kuko
// `kuko:<OurAirports ident>`, Koro `koro:<airline>:<from>-<to>`, Jigyosha `jigyosha:<slug>`.
// Every fact carries sourceUrl, retrievedAt, han (版 of the source), confidence (0..1) and jotai
// (observed | hypothesis | conflict | blocked). Excerpts are at most 125 characters. No personal data.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODEC_DAG_CBOR, cidFor, verifyBlock } from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql } from './ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';
import { REGIONS } from './koku-sekai-registry.mts';

export const CONNECTOR = 'koku-sekai';
export const MANIFEST_SCHEMA = 'yataverse.koku-sekai.manifest/v1';
export const SNAPSHOT_ID = 'koku-sekai';
export const LIVE_URL = 'https://yataverse.com';
export const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ontology', 'koku-sekai');
export const RETRIEVED_AT = '2026-12-17';

const s = 'string', l = 'long', d = 'double', b = 'boolean';
const PROV = { sourceUrl: s, retrievedAt: s, han: s, confidence: d, jotai: s } as const;
type Attr = Record<string, string>;
export interface ObjectTypeDef { id: string; name: string; meaning: string; titleProperty: string; attributes: Attr }
const ot = (id: string, name: string, meaning: string, titleProperty: string, attributes: Attr): ObjectTypeDef => ({ id, name, meaning, titleProperty, attributes: { ...attributes, ...PROV } });

export const OBJECT_TYPES: ObjectTypeDef[] = [
  ot('Shutten', '出典', 'A public source with its fetch status (ok, blocked-403, blocked-429, timeout).', 'url',
    { shuttenId: s, url: s, hyodai: s, kubun: s, status: s, revid: s, sha256: s, bikou: s }),
  ot('Jigyosha', '事業者', 'A company: airline holding company, card issuer.', 'meisho',
    { jigyoshaId: s, meisho: s, eiMeisho: s, shubetsu: s, oyaJigyoshaId: s, kuni: s, joujou: s, wikidataId: s, bikou: s }),
  ot('Kokugaisha', '航空会社', 'An airline keyed by ICAO (else IATA) designator, as in #427 and the travel collector.', 'namae',
    { kokugaishaId: s, jigyoshaId: s, iataCode: s, icaoCode: s, namae: s, namaeJa: s, yobidashiFugo: s, kuni: s, chiiki: s, katsudoChu: b, setsuritsu: s, haishi: s,
      domei: s, domeiKubun: s, oyaMei: s, oyaWikidataId: s, shubetsu: s, lcc: b, joujou: s, jugyoinSu: l, koroSu: l, kishuCodes: s, habuSu: l, wikidataId: s, openflightsId: s, website: s, fukasa: s }),
  ot('KokuDomei', '航空連合', 'An airline alliance (Star Alliance, oneworld, SkyTeam).', 'meisho',
    { domeiId: s, meisho: s, setsuritsu: s, honsha: s, kaiinSu: l, bikou: s }),
  ot('DomeiKaiin', '連合加盟', 'Membership of an airline in an alliance: member, affiliate (via a parent), former, or listed by Wikidata only.', 'kaiinId',
    { kaiinId: s, domeiId: s, kokugaishaId: s, kubun: s, bikou: s }),
  ot('Kuko', '空港', 'An airport keyed by OurAirports ident (travel-collector Kuko).', 'namae',
    { kukoId: s, iataCode: s, icaoCode: s, namae: s, shubetsu: s, kuni: s, toshi: s, ido: d, keido: d }),
  ot('Habu', '拠点空港', 'A hub or base airport of an airline.', 'habuId',
    { habuId: s, kokugaishaId: s, kukoId: s, kubun: s }),
  ot('Koro', '路線', 'A route of an airline (OpenFlights routes.dat, last updated June 2014; a historical snapshot, not the current network).', 'koroId',
    { koroId: s, kokugaishaId: s, shuppatsuKukoId: s, tochakuKukoId: s, kyodoUnko: b, keiyuSu: l, kishu: s }),
  ot('Kishu', '機材', 'Fleet of one airline by aircraft type.', 'kishuMei',
    { kishuId: s, kokugaishaId: s, kishuMei: s, kisu: l, chumon: l, zasekiHaichi: s, kijunBi: s }),
  ot('ZasekiKurasu', '座席クラス', 'A cabin class of an airline.', 'meisho',
    { kurasuId: s, kokugaishaId: s, meisho: s }),
  ot('MileProgram', 'マイレージプログラム', 'An airline loyalty (frequent-flyer) program.', 'meisho',
    { programId: s, meisho: s, kokugaishaId: s, wikidataId: s, setsuritsu: s, website: s, yukoKigen: s, sekisan: s }),
  ot('MileJoutai', 'マイル上級会員', 'A tier of a loyalty program with its qualification condition.', 'meisho',
    { joutaiId: s, programId: s, meisho: s, junjo: l, joken: s }),
  ot('TeikeiKado', '提携カード', 'A co-branded credit card of an airline: issuer, brand, annual fee and mile rate.', 'meisho',
    { kadoId: s, meisho: s, kokugaishaId: s, programId: s, hakkoshaId: s, hakkoshaMei: s, burando: s, nenkaihi: l, mileRitsu: s }),
  ot('UnsoYakkan', '運送約款', 'One version (版) of an airline conditions of carriage.', 'meisho',
    { yakkanId: s, kokugaishaId: s, tekiyoGaisha: s, meisho: s, kubun: s, yukoBi: s, url: s, pdfSha256: s, joSu: l, konkyoKiseiJoId: s }),
  ot('YakkanJo', '約款条項', 'An article of a UnsoYakkan: heading, excerpt (<= 125 chars), paraphrase, topic and the sha256 of its text.', 'yakkanJoId',
    { yakkanJoId: s, yakkanId: s, jo: s, junban: l, midashi: s, bassui: s, yoshi: s, yoshiShubetsu: s, bunrui: s, suchi: s, textSha256: s }),
  ot('Kisei', '規制', 'A regulation or treaty on air passenger rights, liability or airline licensing.', 'meisho',
    { kiseiId: s, meisho: s, kubun: s, shikoBi: s, kaiseiBi: s, chiiki: s, url: s, joSu: l }),
  ot('KiseiJo', '規制条項', 'An article or section of a Kisei: heading, excerpt, paraphrase, topic and text sha256.', 'kiseiJoId',
    { kiseiJoId: s, kiseiId: s, jo: s, junban: l, midashi: s, bassui: s, yoshi: s, yoshiShubetsu: s, bunrui: s, suchi: s, textSha256: s }),
  ot('Tekiyo', '適用', 'Which document governs a topic for an airline or a kind of flight (a rule of thumb, not legal advice).', 'tekiyoId',
    { tekiyoId: s, kokugaishaId: s, bin: s, bunrui: s, yakkanId: s, kiseiId: s, joken: s }),
  ot('AnzenJotai', '安全規制上の状態', 'A safety or regulatory listing of an airline or of all carriers of a country (EU Air Safety List).', 'anzenId',
    { anzenId: s, kokugaishaId: s, kuni: s, risuto: s, kubun: s, namae: s, bikou: s }),
  ot('Zaimu', '財務指標', 'A public financial figure of an airline or its holding company.', 'zaimuId',
    { zaimuId: s, kokugaishaId: s, jigyoshaId: s, kessanKi: s, komoku: s, kingaku: d, tsuka: s, bikou: s }),
];

export const LINK_TYPES = [
  { apiName: 'jigyoshaOya', source: 'Jigyosha', property: 'oyaJigyoshaId', target: 'Jigyosha' },
  { apiName: 'kokugaishaJigyosha', source: 'Kokugaisha', property: 'jigyoshaId', target: 'Jigyosha' },
  { apiName: 'kaiinDomei', source: 'DomeiKaiin', property: 'domeiId', target: 'KokuDomei' },
  { apiName: 'kaiinKokugaisha', source: 'DomeiKaiin', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'habuKokugaisha', source: 'Habu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'habuKuko', source: 'Habu', property: 'kukoId', target: 'Kuko' },
  { apiName: 'koroKokugaisha', source: 'Koro', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'koroShuppatsu', source: 'Koro', property: 'shuppatsuKukoId', target: 'Kuko' },
  { apiName: 'koroTochaku', source: 'Koro', property: 'tochakuKukoId', target: 'Kuko' },
  { apiName: 'kishuKokugaisha', source: 'Kishu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'kurasuKokugaisha', source: 'ZasekiKurasu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'programKokugaisha', source: 'MileProgram', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'joutaiProgram', source: 'MileJoutai', property: 'programId', target: 'MileProgram' },
  { apiName: 'kadoKokugaisha', source: 'TeikeiKado', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'kadoProgram', source: 'TeikeiKado', property: 'programId', target: 'MileProgram' },
  { apiName: 'kadoHakkosha', source: 'TeikeiKado', property: 'hakkoshaId', target: 'Jigyosha' },
  { apiName: 'yakkanKokugaisha', source: 'UnsoYakkan', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'yakkanKonkyo', source: 'UnsoYakkan', property: 'konkyoKiseiJoId', target: 'KiseiJo' },
  { apiName: 'joYakkan', source: 'YakkanJo', property: 'yakkanId', target: 'UnsoYakkan' },
  { apiName: 'joKisei', source: 'KiseiJo', property: 'kiseiId', target: 'Kisei' },
  { apiName: 'tekiyoKokugaisha', source: 'Tekiyo', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'tekiyoYakkan', source: 'Tekiyo', property: 'yakkanId', target: 'UnsoYakkan' },
  { apiName: 'tekiyoKisei', source: 'Tekiyo', property: 'kiseiId', target: 'Kisei' },
  { apiName: 'anzenKokugaisha', source: 'AnzenJotai', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'zaimuKokugaisha', source: 'Zaimu', property: 'kokugaishaId', target: 'Kokugaisha' },
  { apiName: 'zaimuJigyosha', source: 'Zaimu', property: 'jigyoshaId', target: 'Jigyosha' },
] as const;

export type Fact = Record<string, unknown> & { id: string; connectorId: string };
const ATTRS = new Map<string, string[]>(OBJECT_TYPES.map((o) => [o.id, Object.keys(o.attributes)]));
export const typeOf = (f: { id: string }) => f.id.slice(0, f.id.indexOf(':'));

/** A fact of one ObjectType. Every declared property is present (null when unknown). */
export function fact(type: string, key: string, props: Record<string, unknown>): Fact {
  const names = ATTRS.get(type);
  if (!names) throw new Error(`koku-sekai: unknown ObjectType ${type}`);
  for (const k of Object.keys(props)) if (!names.includes(k)) throw new Error(`koku-sekai: ${type} has no property ${k}`);
  const id = `${type}:${key}`;
  const out: Fact = { id, iri: `urn:ks:${crypto.createHash('sha256').update(id).digest('hex').slice(0, 16)}`, connectorId: `${CONNECTOR}.${type}` };
  for (const k of names) { const v = props[k]; out[k] = v === undefined || v === '' ? null : v; }
  return out;
}

export const P = (url: string, han: string, confidence: number, jotai = 'observed') => ({ sourceUrl: url, retrievedAt: RETRIEVED_AT, han, confidence, jotai });

// ── Snapshot ─────────────────────────────────────────────────────────────────

/** Shard families; a region that does not fit is split into r-<XX>-1, r-<XX>-2, ... */
export const SNAPSHOTS = ['jp', 'jp-koro', 'kisei', 'domei', 'zaimu', ...REGIONS.map((r) => `r-${r}`)] as const;
export type SnapshotName = (typeof SNAPSHOTS)[number];

const objectTypesSpec = (types: Set<string>) => OBJECT_TYPES.filter((o) => types.has(o.id)).map((o) => ({ id: o.id, name: o.name, key: ['id'], titleProperty: o.titleProperty, attributes: { ...o.attributes } }));
const connectorsSpec = (types: Set<string>) => OBJECT_TYPES.filter((o) => types.has(o.id)).map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `koku-sekai ${o.id}`, objectType: o.id, status: 'implemented' }));

/** Pin the facts as one snapshot the public Worker accepts. Every ObjectType is declared so a query never fails on a missing table. */
export function buildSnapshot(facts: Fact[], id: string) {
  const ids = new Set<string>();
  for (const f of facts) { if (ids.has(f.id)) throw new Error(`koku-sekai: duplicate fact id ${f.id}`); ids.add(f.id); }
  const types = new Set(OBJECT_TYPES.map((o) => o.id));
  const snap = buildOntologySnapshot({ id, includeDefaults: false, objectTypes: objectTypesSpec(types), connectors: connectorsSpec(types), facts }, { limits: WORKER_SNAPSHOT_LIMITS });
  verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  return { basisCid: snap.basisCid, carBytes: snap.carBytes, blockCids: snap.blockCids, stats: snap.stats };
}

export function danglingLinks(facts: Fact[]): { link: string; from: string; to: string }[] {
  const ids = new Set(facts.map((f) => f.id));
  const out: { link: string; from: string; to: string }[] = [];
  for (const f of facts) for (const lk of LINK_TYPES) {
    if (lk.source !== typeOf(f)) continue;
    const v = f[lk.property];
    if (v !== null && v !== undefined && !ids.has(`${lk.target}:${v}`)) out.push({ link: lk.apiName, from: f.id, to: `${lk.target}:${v}` });
  }
  return out;
}

export function linkCount(facts: Fact[]): number {
  let n = 0;
  for (const f of facts) for (const lk of LINK_TYPES) if (lk.source === typeOf(f) && f[lk.property] !== null) n += 1;
  return n;
}

/** Add to `part` every fact its links point to (one level, then repeated until closed). */
export function closeOver(part: Fact[], all: Map<string, Fact>): Fact[] {
  const have = new Map(part.map((f) => [f.id, f]));
  let queue = [...part];
  while (queue.length) {
    const next: Fact[] = [];
    for (const f of queue) for (const lk of LINK_TYPES) {
      if (lk.source !== typeOf(f)) continue;
      const v = f[lk.property]; if (v === null || v === undefined) continue;
      const id = `${lk.target}:${v}`;
      if (!have.has(id) && all.has(id)) { const t = all.get(id)!; have.set(id, t); next.push(t); }
    }
    queue = next;
  }
  return [...have.values()];
}

// ── Local content-addressed store ────────────────────────────────────────────

export interface Manifest { schema: string; at: string; prev: string | null; snapshots: Record<string, string>; counts: Record<string, number>; links: number; sources: number; published: { url: string; receiptCids: Record<string, string | null>; at: string } | null }

export function defaultStoreDir(): string { return process.env.YATAVERSE_KOKU_SEKAI_DIR ?? path.join(os.homedir(), '.local/share/yataverse/koku-sekai'); }

function plain(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'bigint') return Number(v);
  return v;
}

export class KokuSekaiStore {
  readonly dir: string;
  constructor(dir = defaultStoreDir()) { this.dir = dir; }
  carPath(cid: string) { return path.join(this.dir, 'cars', `${cid}.car`); }
  putCar(cid: string, bytes: Uint8Array) {
    fs.mkdirSync(path.join(this.dir, 'cars'), { recursive: true, mode: 0o700 });
    const p = this.carPath(cid);
    if (!fs.existsSync(p)) { fs.writeFileSync(p + '.tmp', bytes, { mode: 0o600 }); fs.renameSync(p + '.tmp', p); }
  }
  carBytes(cid: string): Uint8Array { return new Uint8Array(fs.readFileSync(this.carPath(cid))); }
  load(cid: string) { return verifyOntologySnapshot(this.carBytes(cid), { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: cid }); }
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
    const bytes = new Uint8Array(fs.readFileSync(path.join(this.dir, 'blocks', cid)));
    verifyBlock(cid, bytes);
    return plain(decodeDagCbor(bytes).value) as Manifest;
  }
  head(): string | null { try { return fs.readFileSync(path.join(this.dir, 'HEAD'), 'utf8').trim() || null; } catch { return null; } }
}

// ── SQL ──────────────────────────────────────────────────────────────────────

export const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

export function sqlLocal(snapshot: ReturnType<typeof verifyOntologySnapshot>, query: string, maxRows = 1000) {
  return executeSql(snapshot, query, { limits: { ...SQL_LIMITS, maxResultRows: maxRows } });
}

export async function sqlLive(cid: string, query: string, opts: { url?: string; fetchImpl?: typeof fetch } = {}) {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(new URL('/ontology/sql', opts.url ?? LIVE_URL), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid, query }), signal: AbortSignal.timeout(60_000) });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(`koku-sekai: live SQL HTTP ${res.status}${body?.error ? ` ${JSON.stringify(body.error)}` : ''}`);
  return body;
}

// ── Kotoba OaC (kotoba/oac/v1) ───────────────────────────────────────────────

const RANGE: Record<string, string> = { string: ':kotoba/String', long: ':kotoba/I64', double: ':kotoba/F64', boolean: ':kotoba/Bool' };
const kebab = (x: string) => x.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

export function toKotoba(): string {
  const out: string[] = [
    '; kotoba/oac/v1 module for the world airline ontology (codex:koku-sekai-ontology-sql, item 1231).',
    '; Generated from src/koku-sekai.mts OBJECT_TYPES / LINK_TYPES by `node scripts/koku-sekai.mts kotoba`; do not edit by hand.',
    '; Keys shared with #427 (yataverse.ribo-jal: Kokugaisha, Kuko, Jigyosha) and with',
    '; network-awai-apex ontology/domains/travel-collector.kotoba (Kuko by OurAirports ident, Koro).',
    '(ontology yataverse.koku-sekai',
    '  (:version 1)', '  (:schema-version "kotoba/oac/v1")', '  (:status :proposed)', '  (:issue "codex:koku-sekai-ontology-sql")',
    '  (:iri-base "https://yataverse.com/ontology/koku-sekai#")', '  (:storage-tier :warm-car)', '  (:storage-backend :backblaze-b2-only)',
  ];
  for (const o of OBJECT_TYPES) {
    const ns = kebab(o.id);
    const props = Object.keys(o.attributes);
    out.push('', `  (class :koku-sekai/${o.id}`, `    (:api-name "${o.id}")`, `    (:display-name "${o.name}")`,
      `    (:primary-key :${ns}/id)`, `    (:title-property :${ns}/${kebab(o.titleProperty)})`,
      `    (:required [:${ns}/id])`, `    (:optional [${props.map((p) => `:${ns}/${kebab(p)}`).join(' ')}])`,
      `    (:meaning ${JSON.stringify(o.meaning)}))`);
    out.push(`  (property :${ns}/id (:domain :koku-sekai/${o.id}) (:range :kotoba/String) (:cardinality :one) (:identity-role :primary-key))`);
    for (const p of props) out.push(`  (property :${ns}/${kebab(p)} (:domain :koku-sekai/${o.id}) (:range ${RANGE[o.attributes[p]]}) (:cardinality :zero-or-one))`);
  }
  out.push('');
  for (const lk of LINK_TYPES) out.push(`  (link :koku-sekai/${lk.apiName} (:from :koku-sekai/${lk.source}) (:to :koku-sekai/${lk.target}) (:foreign-key :${kebab(lk.source)}/${kebab(lk.property)}))`);
  out.push('  )', '');
  return out.join('\n');
}
