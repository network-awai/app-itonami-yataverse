// Multilingual Ontology SQL (codex:ontology-sql-i18n): locale-aware LOWER/UPPER, FORMAT_MESSAGE (MF2 subset),
// LOCALE_FALLBACK_RANK, CANONICAL_LANGUAGE_TAG and VALID_AT over MessagePattern / LocalizedText rows in the
// canonical cloud-itonami/itonami tagengo-rows.v1 shape (fixture subset; the catalog is not copied here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { executeSql, validateSql } from '../src/ontology-sql.mts';
import { executeFoundryOntologySql, parseOntologySqlRequest } from '../src/foundry-ontology-sql.mts';
import { formatMf2, localeFallbackRank, parseMf2 } from '../src/ontology-sql-mf2.mts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/tagengo-rows.fixture.json', import.meta.url), 'utf8'));

function snapshot() {
  return buildOntologySnapshot({
    id: 'tagengo-fixture',
    objectTypes: [
      { id: 'MessagePattern', name: 'MessagePattern', attributes: {}, key: ['patternKey'] },
      { id: 'LocalizedText', name: 'LocalizedText', attributes: {}, key: ['localizedTextId'] },
    ],
    connectors: [
      { id: 'tagengo.patterns', name: 'MessagePattern rows', objectType: 'MessagePattern', status: 'implemented' },
      { id: 'tagengo.texts', name: 'LocalizedText rows', objectType: 'LocalizedText', status: 'implemented' },
    ],
    facts: [
      ...fixture.rows.MessagePattern.map((row, i) => ({ id: 'mp' + i, connectorId: 'tagengo.patterns', ...row })),
      ...fixture.rows.LocalizedText.map((row, i) => ({ id: 'lt' + i, connectorId: 'tagengo.texts', ...row })),
    ],
  });
}

const snap = snapshot();
const one = (sql: string, opts = {}) => executeSql(snap, sql, opts).rows;
const value = (sql: string, opts = {}) => Object.values(one(sql, opts)[0])[0];

// Resolve a message with the tagengo.ts chain: requested tag, same language, English, ja-JP.
const message = (id: string, tag: string, args = '') => `SELECT FORMAT_MESSAGE(pattern, languageTag${args}) AS text, languageTag
  FROM MessagePattern WHERE messageId = '${id}' AND LOCALE_FALLBACK_RANK(languageTag, '${tag}') IS NOT NULL
  ORDER BY LOCALE_FALLBACK_RANK(languageTag, '${tag}'), languageTag LIMIT 1`;

test('i18n: LOWER/UPPER take an optional BCP 47 locale (tr-TR, az, de-DE, lt) and keep the 1-argument form', () => {
  assert.deepEqual(one(`SELECT LOWER('İSTANBUL', 'tr-TR') AS tr, LOWER('İSTANBUL') AS root, UPPER('istanbul', 'tr-TR') AS up,
    UPPER('istanbul', 'en-US') AS en, LOWER('I', 'az') AS az, UPPER('straße', 'de-DE') AS de, LOWER('Ὀδυσσεύς', 'el') AS el`), [{
    tr: 'istanbul', root: 'i̇stanbul', up: 'İSTANBUL', en: 'ISTANBUL', az: 'ı', de: 'STRASSE', el: 'ὀδυσσεύς',
  }]);
  assert.equal(value("SELECT LOWER('Ì', 'lt') AS x"), 'i̇̀');
  assert.equal(value("SELECT LOWER(NULL, 'tr-TR') AS x"), null);
  assert.equal(value("SELECT LOWER('A', NULL) AS x"), null);
  assert.equal(value("SELECT UPPER('a') AS x"), 'A');
  assert.throws(() => one("SELECT LOWER('A', 'not a tag!') AS x"), /sql-invalid-argument/);
  assert.throws(() => one("SELECT LOWER('A', 'tr', 'x') AS x"), /sql-syntax-error/);
  // Foundry-strict Ontology SQL keeps LOWER(str); the Palantir dialect with extensions accepts the locale.
  assert.throws(() => one("SELECT LOWER('A', 'tr') AS x", { dialect: 'palantir', ontologyFunctions: true }), /requires exactly 1 argument/);
  assert.equal(value("SELECT LOWER('I', 'tr') AS x", { dialect: 'palantir' }), 'ı');
});

test('i18n: FORMAT_MESSAGE formats canonical MessagePattern rows (plural, ordinal, select, variables, :date)', () => {
  assert.deepEqual(one(message('shell.bots.count', 'en-US', ", 'count', 0")), [{ text: 'No bots', languageTag: 'en-US' }]);
  assert.equal(one(message('shell.bots.count', 'en-US', ", 'count', 1"))[0].text, '1 bot');
  assert.equal(one(message('shell.bots.count', 'en-US', ", 'count', 1234"))[0].text, '1,234 bots');
  assert.equal(one(message('shell.bots.count', 'ja-JP', ", 'count', 1234"))[0].text, 'Bot 1,234 件');
  assert.equal(one(message('shell.workItems.waiting', 'en-US', ", 'count', 1, 'name', 'Ada'"))[0].text, '1 item waits on Ada');
  assert.equal(one(message('shell.workItems.waiting', 'ja-JP', ", 'name', '佐藤', 'count', 3"))[0].text, '佐藤 さんの判断待ち: 3 件');
  for (const [n, want] of [[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [11, '11th'], [22, '22nd']]) {
    assert.equal(one(message('shell.queue.position', 'en-US', `, 'position', ${n}`))[0].text, `${want} in the queue`);
  }
  assert.equal(one(message('shell.session.state', 'ja-JP', ", 'state', 'waiting'"))[0].text, '入力待ち');
  assert.equal(one(message('shell.session.state', 'en-US', ", 'state', 'paused'"))[0].text, 'Stopped');
  assert.equal(one(message('shell.audit.recordedOn', 'ja-JP', ", 'date', '2026-12-18'"))[0].text, '2026年12月18日 に記録');
  // Dates format in UTC, never the host time zone.
  assert.equal(one(message('shell.audit.recordedOn', 'en-US', ", 'date', '2026-12-18T23:30:00Z'"))[0].text, 'Recorded on December 18, 2026');
  // Arguments may be column values.
  assert.deepEqual(one(`SELECT FORMAT_MESSAGE('{$id} ({$lang})', 'en-US', 'id', messageId, 'lang', languageTag) AS t
    FROM MessagePattern WHERE patternKey = 'fixture.de@de'`), [{ t: 'fixture.de (de)' }]);
});

test('i18n: BCP 47 fallback order matches src/lib/tagengo.ts (requested, same language, English, ja-JP)', () => {
  assert.deepEqual(one(message('shell.bots.count', 'fr-FR', ", 'count', 2")), [{ text: '2 bots', languageTag: 'en-US' }]);
  assert.deepEqual(one(message('shell.bots.count', 'ja', ", 'count', 2")), [{ text: 'Bot 2 件', languageTag: 'ja-JP' }]);
  assert.deepEqual(one(message('fixture.de', 'de-CH', ", 'n', 1")), [{ text: 'Deutsch 1', languageTag: 'de' }]);
  assert.deepEqual(one(message('fixture.de', 'de-AT', ", 'n', 1")), [{ text: 'Österreich 1', languageTag: 'de-AT' }]);
  assert.deepEqual(one(message('fixture.only-en', 'ja-JP')), [{ text: 'English only', languageTag: 'en-US' }]);
  assert.deepEqual(one(`SELECT languageTag, LOCALE_FALLBACK_RANK(languageTag, 'de-CH') AS r FROM MessagePattern
    WHERE messageId IN ('fixture.de', 'shell.bots.count') ORDER BY r, languageTag`), [
    { languageTag: 'de', r: 1 }, { languageTag: 'de-AT', r: 2 }, { languageTag: 'en-US', r: 4 }, { languageTag: 'ja-JP', r: 5 },
  ]);
  assert.equal(localeFallbackRank('en', 'fr'), 3);
  assert.equal(localeFallbackRank('ja', 'fr'), 6);
  assert.equal(localeFallbackRank('ko-KR', 'fr'), null);
  assert.equal(localeFallbackRank('ko-KR', 'fr', 'ko-KR'), 5);
  assert.equal(value("SELECT LOCALE_FALLBACK_RANK('pt-BR', 'pt-PT', 'pt-BR') AS r"), 2);
  assert.equal(value("SELECT LOCALE_FALLBACK_RANK(NULL, 'en') AS r"), null);
  assert.equal(value("SELECT LOCALE_FALLBACK_RANK('bad tag!', 'en') AS r"), null);
  assert.throws(() => one("SELECT LOCALE_FALLBACK_RANK('en', 'bad tag!') AS r"), /sql-invalid-argument/);
  assert.deepEqual(one("SELECT CANONICAL_LANGUAGE_TAG('EN-us') AS a, CANONICAL_LANGUAGE_TAG('ja_JP') AS b, CANONICAL_LANGUAGE_TAG(NULL) AS c"),
    [{ a: 'en-US', b: null, c: null }]);
});

test('i18n: unknown messageId gives no row (NULL as a scalar subquery); a resolution error gives NULL', () => {
  assert.deepEqual(one(message('no.such.message', 'ja-JP')), []);
  assert.equal(value(`SELECT (SELECT FORMAT_MESSAGE(pattern, languageTag) FROM MessagePattern WHERE messageId = 'no.such.message'
    ORDER BY LOCALE_FALLBACK_RANK(languageTag, 'ja-JP') LIMIT 1) AS t`), null);
  // Missing variable, NULL argument, bad operand and unknown function: NULL, never half-formatted text.
  assert.equal(value("SELECT FORMAT_MESSAGE('Hi {$name}', 'en-US') AS t"), null);
  assert.equal(value("SELECT FORMAT_MESSAGE('Hi {$name}', 'en-US', 'name', NULL) AS t"), null);
  assert.equal(value("SELECT FORMAT_MESSAGE('{$n :integer}', 'en-US', 'n', 'abc') AS t"), null);
  assert.equal(value("SELECT FORMAT_MESSAGE('{$n :currency}', 'en-US', 'n', 1) AS t"), null);
  assert.equal(value("SELECT FORMAT_MESSAGE(NULL, 'en-US') AS t"), null);
  assert.equal(value("SELECT FORMAT_MESSAGE('x', NULL) AS t"), null);
  // COALESCE falls back to the next language when the first one cannot format (tagengo.ts behaviour).
  assert.equal(value(`SELECT COALESCE(FORMAT_MESSAGE('{$missing}', 'ja-JP'), FORMAT_MESSAGE('Fallback', 'en-US')) AS t`), 'Fallback');
});

test('i18n: an invalid pattern fails closed with sql-invalid-message-pattern; bad call shapes are syntax errors', () => {
  assert.throws(() => one("SELECT FORMAT_MESSAGE(pattern, languageTag, 'n', 1) AS t FROM MessagePattern WHERE messageId = 'fixture.broken'"),
    /sql-invalid-message-pattern: missing-syntax/);
  for (const [pattern, type] of [
    ['.match $x * {{a}}', 'missing-selector-annotation'],
    ['.input {$x :integer} .match $x 1 {{one}}', 'missing-fallback'],
    ['.input {$x :integer} .match $x one {{a}} one {{b}} * {{c}}', 'duplicate-variant'],
    ['.input {$x :integer} .match $x one two {{a}} * {{c}}', 'variant-key-mismatch'],
    ['.input {$x :string} .input {$x :string} {{a}}', 'duplicate-declaration'],
    ['.foo {{x}}', 'parse-error'],
    ['hi }', 'parse-error'],
    ['bad \\q', 'bad-escape'],
  ]) {
    assert.throws(() => one(`SELECT FORMAT_MESSAGE('${pattern.replace(/'/g, "''")}', 'en-US', 'x', 1) AS t`),
      new RegExp('sql-invalid-message-pattern: ' + type), pattern);
  }
  assert.throws(() => one("SELECT FORMAT_MESSAGE('x') AS t"), /sql-syntax-error/);
  assert.throws(() => one("SELECT FORMAT_MESSAGE('x', 'en', 'n') AS t"), /sql-syntax-error/);
  assert.throws(() => one("SELECT FORMAT_MESSAGE('x', 'en', 'n', 1, 'n', 2) AS t"), /given twice/);
  assert.throws(() => one("SELECT FORMAT_MESSAGE('x', 'en', 1, 1) AS t"), /argument names must be non-empty strings/);
  assert.throws(() => one("SELECT FORMAT_MESSAGE('x', 'bad tag!') AS t"), /sql-invalid-argument/);
  assert.throws(() => one("SELECT VALID_AT(NULL, NULL) AS t"), /sql-syntax-error/);
  assert.throws(() => one("SELECT CANONICAL_LANGUAGE_TAG() AS t"), /sql-syntax-error/);
  assert.throws(() => validateSql(snap, "SELECT LOCALE_FALLBACK_RANK('en') AS t"), /sql-syntax-error/);
});

test('i18n: the formatted output honours maxOutputBytes', () => {
  const opts = { limits: { maxOutputBytes: 64 } };
  assert.equal(value("SELECT FORMAT_MESSAGE('{$x}', 'en', 'x', 'short') AS t", opts), 'short');
  assert.throws(() => one("SELECT FORMAT_MESSAGE('{$x}{$x}{$x}', 'en', 'x', REPEAT_SAFE) AS t".replace('REPEAT_SAFE', "'" + 'y'.repeat(30) + "'"), opts),
    /output-size-exceeded/);
});

test('i18n: LocalizedText with fallback order and a half-open validity window', () => {
  const localized = (tag: string, at: string) => one(`SELECT text, languageTag FROM LocalizedText
    WHERE subjectRef = 'fixture:subject' AND field = 'title' AND VALID_AT(validFrom, validTo, '${at}')
      AND LOCALE_FALLBACK_RANK(languageTag, '${tag}') IS NOT NULL
    ORDER BY LOCALE_FALLBACK_RANK(languageTag, '${tag}'), languageTag LIMIT 1`);
  assert.deepEqual(localized('ja-JP', '2026-11-30T23:59:59Z'), [{ text: '旧タイトル', languageTag: 'ja-JP' }]);
  assert.deepEqual(localized('ja-JP', '2026-12-01T00:00:00Z'), [{ text: '新タイトル', languageTag: 'ja-JP' }]);
  assert.deepEqual(localized('fr-FR', '2026-12-18T00:00:00Z'), [{ text: 'Title', languageTag: 'en-US' }]);
  // validFrom 2027-01-01T00:00:00+09:00 is 2026-12-31T15:00:00Z: offsets compare as instants, not strings.
  assert.deepEqual(one(`SELECT text FROM LocalizedText WHERE subjectRef = 'fixture:subject' AND languageTag = 'en-US'
    AND VALID_AT(validFrom, validTo, '2026-12-31T15:00:00Z') ORDER BY text`), [{ text: 'Future title' }, { text: 'Title' }]);
  assert.deepEqual(one(`SELECT text FROM LocalizedText WHERE subjectRef = 'SyachiBot:bot:kanji' AND field = 'purpose'
    AND VALID_AT(validFrom, validTo, '2026-12-18') ORDER BY LOCALE_FALLBACK_RANK(languageTag, 'en-GB') LIMIT 1`),
  [{ text: 'Session tracking, bot coordination, and 21mbp OSDK oversight' }]);
  assert.equal(value("SELECT VALID_AT(NULL, NULL, NULL) AS v"), null);
  assert.equal(value("SELECT VALID_AT(NULL, NULL, '2026-12-18') AS v"), true);
  assert.throws(() => one("SELECT VALID_AT('yesterday', NULL, '2026-12-18') AS v"), /sql-invalid-argument/);
});

test('i18n: Foundry-strict Ontology SQL rejects the extensions; the extension mode returns Arrow Utf8/Int32/Bool', () => {
  for (const fn of ["FORMAT_MESSAGE('x', 'en')", "LOCALE_FALLBACK_RANK('en', 'en')", "CANONICAL_LANGUAGE_TAG('en')", 'VALID_AT(NULL, NULL, NULL)']) {
    assert.throws(() => one(`SELECT ${fn} AS x`, { dialect: 'palantir', ontologyFunctions: true }), /sql-unsupported-function/);
  }
  const request = parseOntologySqlRequest({
    query: "SELECT FORMAT_MESSAGE('{$n :integer} 件', 'ja-JP', 'n', 3) AS t, LOCALE_FALLBACK_RANK('en', 'fr') AS r, VALID_AT(NULL, NULL, '2026-12-18') AS v",
  });
  assert.throws(() => executeFoundryOntologySql(snap, request), /OntologyQueryFailed/);
  const arrow = executeFoundryOntologySql(snap, request, undefined, undefined, undefined, true);
  assert.ok(arrow.byteLength > 0);
  const describe = executeSql(snap, request.query, { dialect: 'palantir', describeResult: true });
  assert.deepEqual(describe.rows, [{ t: '3 件', r: 3, v: true }]);
});

test('i18n: MF2 evaluator details (escapes, literals, markup, .local, exact keys, RTL isolation)', () => {
  const f = (p: string, args: Record<string, unknown> = {}, tag = 'en') => formatMf2(p, tag, new Map(Object.entries(args)));
  assert.equal(f('  hi {$x}', { x: 1 }), '  hi 1');
  assert.equal(f('{|lit|} {|a\\|b|} \\{x\\}'), 'lit a|b {x}');
  assert.equal(f('a {#b}x{/b} {#br/}'), 'a x ');
  assert.equal(f('{$x @attr=1}', { x: 'v' }), 'v');
  assert.equal(f('.local $y = {$x :number minimumFractionDigits=2} {{y={$y}}}', { x: 3 }), 'y=3.00');
  assert.equal(f('.input {$x :number select=exact} .match $x 1 {{exact}} one {{cat}} * {{other}}', { x: 1 }), 'exact');
  assert.equal(f('.input {$x :number} .match $x 1.0 {{exact}} * {{other}}', { x: 1 }), 'other');
  assert.equal(f('{$x :integer}', { x: 2.5 }), '3');
  assert.equal(f('{$x :integer}', { x: 10n }), '10');
  assert.equal(f('{$x :integer useGrouping=never}', { x: 12345 }), '12345');
  assert.equal(f('{$x}', { x: 1234.5 }, 'de-DE'), '1.234,5');
  assert.equal(f('{$x :time}', { x: '2026-12-18T13:05:00Z' }), '1:05 PM');
  assert.equal(f('x {$x} y', { x: 'abc' }, 'ar'), 'x \u2068abc\u2069 y');
  assert.equal(f('.input {$a :string} .input {$b :integer} .match $a $b x one {{x1}} x * {{x*}} * one {{*1}} * * {{**}}', { a: 'x', b: 5 }), 'x*');
  assert.equal(f('.input {$a :string} .input {$b :integer} .match $a $b x one {{x1}} x * {{x*}} * one {{*1}} * * {{**}}', { a: 'y', b: 1 }), '*1');
  assert.equal(parseMf2('Bot {$count :integer} 件'), parseMf2('Bot {$count :integer} 件'), 'compiled patterns are cached');
});
