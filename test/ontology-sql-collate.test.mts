// Locale-aware ORDER BY ... COLLATE in Yataverse Ontology SQL (codex:ontology-sql-collate).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { executeSql, parseSql, validateSql } from '../src/ontology-sql.mts';
import { executeFoundryOntologySql, parseOntologySqlRequest } from '../src/foundry-ontology-sql.mts';

const snap = buildOntologySnapshot({
  id: 'collate-fixture',
  objectTypes: [{ id: 'Word', name: 'Word', attributes: {}, key: ['wordId'] }],
  connectors: [{ id: 'words', name: 'Word rows', objectType: 'Word', status: 'implemented' }],
  facts: [
    ['w1', 'b', 'en'], ['w2', 'A', 'en'], ['w3', 'a', 'en'], ['w4', 'é', 'en'], ['w5', 'e', 'en'], ['w6', 'Z', 'en'],
    ['w7', 'ä', 'de'], ['w8', 'z', 'de'], ['w9', 'ö', 'de'], ['w10', 'o', 'de'],
  ].map(([wordId, text, lang], i) => ({ id: 'f' + i, connectorId: 'words', wordId, text, lang })),
});

const rows = (sql: string, opts = {}) => executeSql(snap, sql, opts).rows;
const col = (sql: string, name = 'x', opts = {}) => rows(sql, opts).map(r => r[name]);
const union = (values: (string | null)[]) => '(' + values
  .map(v => `SELECT ${v === null ? 'NULL' : `'${v}'`} AS x`).join(' UNION ALL ') + ') t';
const sorted = (values: string[], tag: string) =>
  [...values].sort(new Intl.Collator(tag, { usage: 'sort', sensitivity: 'variant' }).compare);

const JA = ['漢字', 'アイウエオ', 'あいうえお', 'ｱｲｳｴｵ', 'カ', 'か', 'a', 'Ａ', 'b'];

test('COLLATE: without COLLATE Utf8 keeps code-point order', () => {
  assert.deepEqual(col(`SELECT x FROM ${union(['b', 'A', 'a', 'é', 'e'])} ORDER BY x`), ['A', 'a', 'b', 'e', 'é']);
});

test('COLLATE en-US: case and accents are tertiary/secondary differences (a < A < b, e < é)', () => {
  const sql = (order: string) => `SELECT x FROM ${union(['b', 'A', 'a', 'é', 'e', 'Z'])} ORDER BY x ${order}`;
  assert.deepEqual(col(sql("COLLATE 'en-US'")), ['a', 'A', 'b', 'e', 'é', 'Z']);
  assert.deepEqual(col(sql("COLLATE 'en-US' ASC")), ['a', 'A', 'b', 'e', 'é', 'Z']);
  assert.deepEqual(col(sql("COLLATE 'en-US' DESC")), ['Z', 'é', 'e', 'b', 'A', 'a']);
  // bare and double-quoted tag spellings
  assert.deepEqual(col(sql('COLLATE en-US')), ['a', 'A', 'b', 'e', 'é', 'Z']);
  assert.deepEqual(col(sql('COLLATE "en-US"')), ['a', 'A', 'b', 'e', 'é', 'Z']);
  // tag extension: upper case first
  assert.deepEqual(col(sql("COLLATE 'en-US-u-kf-upper'")), ['A', 'a', 'b', 'e', 'é', 'Z']);
});

test('COLLATE ja-JP: hiragana, katakana, half/full width and kanji follow the ICU ja collation', () => {
  const got = col(`SELECT x FROM ${union(JA)} ORDER BY x COLLATE 'ja-JP'`);
  assert.deepEqual(got, ['a', 'Ａ', 'b', 'あいうえお', 'アイウエオ', 'ｱｲｳｴｵ', 'か', 'カ', '漢字']);
  // ICU ja tells hiragana from katakana only at the quaternary level, which Intl.Collator does not expose:
  // the collator tie is broken by code point, so hiragana sorts before katakana (as in JIS X 4061).
  assert.equal(new Intl.Collator('ja-JP', { usage: 'sort', sensitivity: 'variant' }).compare('あいうえお', 'アイウエオ'), 0);
  assert.deepEqual(got.filter(v => !['あいうえお', 'アイウエオ', 'か', 'カ'].includes(v)),
    sorted(JA, 'ja-JP').filter(v => !['あいうえお', 'アイウエオ', 'か', 'カ'].includes(v)));
  // Latin before kana before kanji; the kana variants of one syllable are adjacent.
  assert.ok(got.indexOf('b') < got.indexOf('あいうえお') && got.indexOf('あいうえお') < got.indexOf('漢字'));
  assert.ok(Math.abs(got.indexOf('カ') - got.indexOf('か')) === 1);
  assert.ok(got.indexOf('a') + 1 === got.indexOf('Ａ'), 'full-width Ａ sorts next to a');
  for (const kana of ['あいうえお', 'アイウエオ', 'ｱｲｳｴｵ']) assert.ok(got.indexOf(kana) < got.indexOf('カ'), kana);
  // code-point order puts the half-width katakana after the kanji
  const raw = col(`SELECT x FROM ${union(JA)} ORDER BY x`);
  assert.ok(raw.indexOf('ｱｲｳｴｵ') > raw.indexOf('漢字'));
});

test('COLLATE de-DE, sv-SE and tr-TR differ where the languages differ', () => {
  const words = ['ö', 'z', 'a', 'å', 'ä', 'o'];
  assert.deepEqual(col(`SELECT x FROM ${union(words)} ORDER BY x COLLATE 'de-DE'`), ['a', 'å', 'ä', 'o', 'ö', 'z']);
  assert.deepEqual(col(`SELECT x FROM ${union(words)} ORDER BY x COLLATE 'sv-SE'`), ['a', 'o', 'z', 'å', 'ä', 'ö']);
  const tr = ['ı', 'i', 'h', 'j', 'İ', 'I'];
  assert.deepEqual(col(`SELECT x FROM ${union(tr)} ORDER BY x COLLATE 'tr-TR'`), sorted(tr, 'tr-TR'));
  assert.deepEqual(sorted(tr, 'tr-TR'), ['h', 'ı', 'I', 'i', 'İ', 'j']);
});

test('COLLATE keeps NULL placement: default, NULLS FIRST and NULLS LAST, ASC and DESC', () => {
  const src = union(['b', null, 'A', 'a']);
  assert.deepEqual(col(`SELECT x FROM ${src} ORDER BY x COLLATE 'en-US'`), [null, 'a', 'A', 'b']);
  assert.deepEqual(col(`SELECT x FROM ${src} ORDER BY x COLLATE 'en-US' NULLS LAST`), ['a', 'A', 'b', null]);
  assert.deepEqual(col(`SELECT x FROM ${src} ORDER BY x COLLATE 'en-US' DESC`), ['b', 'A', 'a', null]);
  assert.deepEqual(col(`SELECT x FROM ${src} ORDER BY x COLLATE 'en-US' DESC NULLS FIRST`), [null, 'b', 'A', 'a']);
  // the same placement as without COLLATE
  assert.deepEqual(col(`SELECT x FROM ${src} ORDER BY x DESC`).map(v => v === null), [false, false, false, true]);
});

test('COLLATE on Utf8 columns, LOWER/UPPER results, multi-key ORDER BY and LIMIT (top-N heap)', () => {
  assert.deepEqual(col("SELECT text FROM Word WHERE lang = 'en' ORDER BY text COLLATE 'en-US'", 'text'),
    ['a', 'A', 'b', 'e', 'é', 'Z']);
  assert.deepEqual(col("SELECT UPPER(text) AS u FROM Word WHERE lang = 'de' ORDER BY UPPER(text, 'de-DE') COLLATE 'de-DE'", 'u'),
    ['Ä', 'O', 'Ö', 'Z']);
  assert.deepEqual(col("SELECT LOWER(text) AS l FROM Word WHERE lang = 'en' ORDER BY LOWER(text) COLLATE 'en-US' DESC, text", 'l'),
    ['z', 'é', 'e', 'b', 'a', 'a']);
  assert.deepEqual(rows("SELECT lang, text FROM Word ORDER BY lang DESC, text COLLATE 'de-DE' LIMIT 3").map(r => r.text),
    ['a', 'A', 'b']);
  assert.deepEqual(col("SELECT text FROM Word ORDER BY text COLLATE 'sv-SE' DESC LIMIT 2 OFFSET 1", 'text'), ['ä', 'Z']);
});

test('COLLATE in window functions: ROW_NUMBER, RANK and peers follow the collation', () => {
  const r = rows(`SELECT x, ROW_NUMBER() OVER (ORDER BY x COLLATE 'sv-SE') AS n,
    RANK() OVER (ORDER BY x COLLATE 'sv-SE' DESC) AS r FROM ${union(['ö', 'z', 'a', 'z'])} ORDER BY n`);
  assert.deepEqual(r.map(row => [row.x, row.n, row.r]), [['a', 1, 4], ['z', 2, 2], ['z', 3, 2], ['ö', 4, 1]]);
  const de = rows(`SELECT x, ROW_NUMBER() OVER (ORDER BY x COLLATE 'de-DE') AS n FROM ${union(['ö', 'z', 'a'])} ORDER BY n`);
  assert.deepEqual(de.map(row => row.x), ['a', 'ö', 'z']);
  const part = rows(`SELECT lang, text, ROW_NUMBER() OVER (PARTITION BY lang ORDER BY text COLLATE 'en-US') AS n
    FROM Word ORDER BY lang, n`);
  assert.deepEqual(part.filter(row => row.lang === 'en').map(row => row.text), ['a', 'A', 'b', 'e', 'é', 'Z']);
});

test('COLLATE in set-operation ORDER BY (UNION, UNION ALL, EXCEPT)', () => {
  assert.deepEqual(col("SELECT 'b' AS x UNION ALL SELECT 'A' UNION ALL SELECT 'a' ORDER BY x COLLATE 'en-US'"), ['a', 'A', 'b']);
  assert.deepEqual(col("SELECT 'ö' AS x UNION SELECT 'z' UNION SELECT 'a' ORDER BY x COLLATE 'sv-SE' DESC"), ['ö', 'z', 'a']);
  assert.deepEqual(col("SELECT text AS x FROM Word EXCEPT SELECT 'Z' ORDER BY x COLLATE 'de-DE' LIMIT 4"), ['a', 'A', 'ä', 'b']);
});

test('COLLATE fails closed on a malformed or unsupported tag (sql-invalid-language-tag)', () => {
  for (const tag of ["'xx'", "'und'", "'not a tag'", "''", '42', 'i-klingon']) {
    assert.throws(() => rows(`SELECT x FROM ${union(['a'])} ORDER BY x COLLATE ${tag}`),
      { code: 'sql-invalid-language-tag' }, tag);
  }
  assert.throws(() => validateSql(snap, "SELECT 1 AS x ORDER BY x COLLATE 'qaa'"), { code: 'sql-invalid-language-tag' });
  // the tag is canonicalized
  assert.equal(parseSql("SELECT 1 AS x ORDER BY x COLLATE 'JA-jp'").orderBy[0].collation, 'ja-JP');
  assert.equal(parseSql('SELECT 1 AS x ORDER BY x').orderBy[0].collation, undefined);
});

test('COLLATE: palantir dialect with extensions accepts it, Foundry-strict Ontology SQL rejects it', () => {
  assert.deepEqual(col("SELECT x FROM (SELECT 'b' AS x UNION ALL SELECT 'A' UNION ALL SELECT 'a') t ORDER BY x COLLATE 'en-US'",
    'x', { dialect: 'palantir' }), ['a', 'A', 'b']);
  assert.throws(() => parseSql("SELECT 1 AS x ORDER BY x COLLATE 'en-US'", { ontologyFunctions: true }),
    { code: 'sql-unsupported-construct' });
  const request = parseOntologySqlRequest({ query: "SELECT text FROM Word ORDER BY text COLLATE 'en-US'" });
  assert.throws(() => executeFoundryOntologySql(snap, request), /QueryParseError/);
});
