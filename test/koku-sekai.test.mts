import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EXAMPLES } from '../scripts/koku-sekai.mts';
import { kokuSekaiFacts } from '../src/koku-sekai-facts.mts';
import { parseCfr, parseDat, parseYakkan, EXCERPT_MAX } from '../src/koku-sekai-parse.mts';
import { validateJo } from '../src/koku-sekai-murakumo.mts';
import { DATA_DIR, OBJECT_TYPES, buildSnapshot, danglingLinks, sqlLocal, toKotoba, typeOf } from '../src/koku-sekai.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';

const built = kokuSekaiFacts();
const all = built.facts;
const rows = (r: any): any[] => r?.result?.rows ?? r?.rows ?? [];

test('every object has its source, retrieval date, version and confidence', () => {
  for (const f of all) {
    assert.match(String(f.sourceUrl), /^https:\/\//, f.id);
    assert.match(String(f.retrievedAt), /^\d{4}-\d{2}-\d{2}/, f.id);
    assert.ok(f.han, `${f.id}: han`);
    assert.ok(typeof f.confidence === 'number' && f.confidence > 0 && f.confidence <= 1, f.id);
    assert.ok(['observed', 'hypothesis', 'conflict', 'blocked'].includes(String(f.jotai)), `${f.id}: ${f.jotai}`);
  }
});

test('article texts are excerpts of at most 125 characters; the committed data never holds full text', () => {
  for (const f of all) if (typeof f.bassui === 'string') assert.ok([...f.bassui].length <= EXCERPT_MAX, f.id);
  for (const name of ['unso-yakkan.json', 'kisei.json']) for (const d of JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'))) for (const j of d.jo) {
    assert.ok(!('text' in j), `${d.id} ${j.jo}`);
    assert.match(j.textSha256, /^[0-9a-f]{64}$/);
  }
});

test('no personal data: no person, member number or contact fields, no card-number-like strings', () => {
  const banned = /^(kaiinBango|kadoBango|meigi|shimei|denwa|jusho|email|passport|seinengappi)$/i;
  for (const o of OBJECT_TYPES) for (const a of Object.keys(o.attributes)) assert.doesNotMatch(a, banned, `${o.id}.${a}`);
  for (const f of all) for (const [k, v] of Object.entries(f)) if (typeof v === 'string' && k !== 'iri') assert.doesNotMatch(v, /\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/, f.id);
});

test('kotoba module is generated from the ObjectTypes', () => {
  assert.equal(fs.readFileSync(path.join(DATA_DIR, 'koku-sekai.kotoba'), 'utf8'), toKotoba());
});

test('keys are shared with #427: JAL and ANA by ICAO designator, airports by OurAirports ident', () => {
  const ids = new Set(all.map((f) => f.id));
  for (const k of ['JAL', 'ANA', 'APJ', 'SKY', 'ADO', 'SNJ', 'SFJ', 'JJP', 'TZP', 'SJO']) assert.ok(ids.has(`Kokugaisha:kokugaisha:${k}`), k);
  assert.ok(ids.has('Kuko:kuko:RJTT'));
  assert.ok(built.counts.airlines > 7000, String(built.counts.airlines));
});

test('every shard fits the public Worker and resolves its own links', () => {
  for (const [name, facts] of Object.entries(built.shards)) {
    assert.deepEqual(danglingLinks(facts), [], name);
    assert.ok(facts.length <= WORKER_SNAPSHOT_LIMITS.maxFacts, name);
  }
  const names = Object.keys(built.shards);
  for (const r of ['AS', 'EU', 'NA', 'SA', 'AF', 'OC']) assert.ok(names.some((n) => n === `r-${r}` || n.startsWith(`r-${r}-`)), r);
  // Every airline is in exactly one region shard as a primary row.
  const primary = new Map<string, number>();
  for (const [name, facts] of Object.entries(built.shards)) if (name.startsWith('r-')) for (const f of facts) if (typeOf(f) === 'Kokugaisha' && name.startsWith(`r-${f.chiiki}`)) primary.set(f.id, (primary.get(f.id) ?? 0) + 1);
  assert.equal(primary.size, built.counts.airlines);
  assert.ok([...primary.values()].every((n) => n === 1));
});

test('example queries answer locally on the jp, kisei and domei snapshots', () => {
  for (const name of ['jp', 'kisei', 'domei']) {
    const snap = buildSnapshot(built.shards[name], `koku-sekai.${name}`);
    const v = verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
    for (const ex of EXAMPLES.filter((e) => e.snapshot === name)) assert.ok(rows(sqlLocal(v, ex.sql)).length > 0, ex.name);
  }
});

test('parsers: 約款 articles, OpenFlights quoting, eCFR sections', () => {
  const y = parseYakkan('目次\n第１条 定義 ........ 1\n第１条   定義\nこの約款において\n第２条 （約款の適用）\n１．この約款は\n第２条の２ 特則\nx\n');
  assert.deepEqual(y.map((a) => [a.jo, a.midashi]), [['1', '定義'], ['2', '約款の適用'], ['2-2', '特則']]);
  assert.deepEqual(parseDat('1,"A, ""B""",\\N,"X"\n'), [['1', 'A, "B"', null, 'X']]);
  const c = parseCfr('<DIV8 N="260.6" TYPE="SECTION"><HEAD>&#xA7; 260.6 Refunding fare.</HEAD><P>(a) A carrier must</P></DIV8>');
  assert.deepEqual(c.map((a) => [a.jo, a.midashi]), [['260.6', 'Refunding fare']]);
});

test('Murakumo drafts are rejected when they copy the source', () => {
  const text = 'この運送約款は、会社の旅客及び手荷物の国内航空運送並びにこれに付随する業務に適用します。';
  assert.equal(validateJo({ prompt: `Text:\n${text}` }, { bunrui: 'tekiyo', yoshi: text }).ok, false);
  assert.equal(validateJo({ prompt: `Text:\n${text}` }, { bunrui: 'tekiyo', yoshi: '国内線の旅客と手荷物の運送に適用される。' }).ok, true);
  assert.equal(validateJo({ prompt: 'Text:\nx' }, { bunrui: 'unknown', yoshi: 'x' }).ok, false);
});
