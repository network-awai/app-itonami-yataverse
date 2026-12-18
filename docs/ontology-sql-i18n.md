# Multilingual Ontology SQL (codex:ontology-sql-i18n)

Yataverse Ontology SQL can format and localize the multilingual rows of cloud-itonami/itonami
(`ontology/tagengo.mts` → `ontology/generated/tagengo-rows.json`: `MessagePattern` and `LocalizedText`).
The catalog is not copied into Yataverse. The functions read the rows of whatever `MessagePattern` /
`LocalizedText` table the query is given.

The capability and its design decision are recorded as ontology-as-code in
[`ontology/sql-i18n/sql-i18n.mts`](../ontology/sql-i18n/sql-i18n.mts). The evaluator is
[`src/ontology-sql-mf2.mts`](../src/ontology-sql-mf2.mts).

## Where the functions are available

| Mode | Locale `LOWER`/`UPPER` | `FORMAT_MESSAGE`, `LOCALE_FALLBACK_RANK`, `CANONICAL_LANGUAGE_TAG`, `VALID_AT` |
|---|---|---|
| Yataverse dialect (`POST /ontology/sql`, snapshot-v2 SQL, CLI/MCP) | yes | yes |
| Palantir dialect with extensions (`YATAVERSE_SQL_EXTENSIONS=true`, loopback `ontologySqlExtensions`) | yes | yes |
| Foundry-strict Ontology SQL (`ontologyFunctions`, the default Foundry endpoint) | one-argument form only | rejected with `sql-unsupported-function` |

Foundry's Ontology SQL has no such functions. The strict endpoint keeps its documented function list.

## Functions

| Function | Returns | NULL handling | Errors |
|---|---|---|---|
| `LOWER(str [, languageTag])`, `UPPER(str [, languageTag])` | Utf8 | NULL `str` or tag → NULL | malformed tag: `sql-invalid-argument` |
| `FORMAT_MESSAGE(pattern, languageTag [, name, value]...)` | Utf8 | NULL pattern or tag → NULL. A missing or NULL variable, bad operand or unknown function → NULL | MF2 syntax or data-model error: `sql-invalid-message-pattern` (fail closed). Odd pairs, repeated or non-string names: `sql-syntax-error` / `sql-invalid-argument`. Output over `maxOutputBytes`: `output-size-exceeded` |
| `LOCALE_FALLBACK_RANK(candidateTag, requestedTag [, defaultTag])` | Int32 | NULL argument, malformed candidate, or a candidate outside the chain → NULL | malformed requested or default tag: `sql-invalid-argument` |
| `CANONICAL_LANGUAGE_TAG(tag)` | Utf8 | NULL or malformed → NULL | arity only |
| `VALID_AT(validFrom, validTo, at)` | Bool | NULL `at` → NULL; a NULL bound is open | a value that is not a timestamp: `sql-invalid-argument` |

Locale case mapping is `String.prototype.toLocaleLowerCase/UpperCase` with the canonical tag
(Unicode SpecialCasing: tr/az dotted and dotless I, lt dot above, `ß` → `SS`). The one-argument form is unchanged.

`VALID_AT` uses the half-open window `[validFrom, validTo)` and compares instants. `+09:00` and `Z` values compare
correctly, where comparing the strings would not.

### Fallback order

`LOCALE_FALLBACK_RANK` is the chain of `negotiateLanguageTags` in itonami `src/lib/tagengo.ts` for one requested tag.
Lower ranks are preferred:

| Rank | Candidate |
|---|---|
| 0 | the requested tag exactly (canonical BCP 47) |
| 1 | the bare primary language of the requested tag (`de` for `de-CH`) |
| 2 | another region of that language (`de-AT` for `de-CH`) |
| 3 | `en` |
| 4 | another English region (`en-US`) |
| 5 | the default tag (`ja-JP`, or the third argument) |
| 6 | another region of the default language |
| NULL | not in the chain |

Several candidates of the same rank keep the order of the next `ORDER BY` key (tagengo.ts uses catalog order). Add
`languageTag` as a second key for a deterministic result.

tagengo.ts tries the next language when a pattern cannot be formatted. In SQL, use `COALESCE` over the candidates, or
add `AND FORMAT_MESSAGE(...) IS NOT NULL` to the `WHERE` clause.

### Unknown messageId

A scalar function cannot read a table, so there is no `MESSAGE_FORMAT(messageId, ...)`. The message is resolved
with `WHERE messageId = ...` and `ORDER BY LOCALE_FALLBACK_RANK(...) LIMIT 1`. An unknown `messageId` returns no row.
As a scalar subquery it returns NULL.

## Supported MF2 subset

Syntax: Unicode MessageFormat 2 (LDML 48 `message.abnf`). Supported:

- simple messages (leading whitespace is kept) and quoted patterns `{{…}}`; escapes `\\ \{ \} \|`
- `.input` and `.local` declarations; `.match` with one or more selectors, number-literal, quoted and unquoted keys,
  and the `*` catch-all
- expressions with a variable, a literal or only a function; options with literal or variable values
- `@attributes` are ignored. Markup `{#b}`, `{/b}` and `{#br/}` formats to the empty string
- `:string`; `:number` and `:integer` (`select=plural|ordinal|exact`, digit options, `useGrouping`, `signDisplay`)
- the LDML 48 draft `:date`, `:time` and `:datetime` (`length` or `style`). These are formatted in **UTC**, never in
  the host time zone, so the output is deterministic
- bidi isolation (U+2068/U+2069) around placeholders only for right-to-left locales, as in tagengo.ts

Not supported: `:currency`, `:percent`, `:unit`, `:math`, `:offset` and custom functions. These are resolution
errors, so the result is NULL. `u:` options are ignored.

Data-model checks throw `sql-invalid-message-pattern` with the MF2 error type: `missing-selector-annotation`,
`variant-key-mismatch`, `duplicate-variant`, `missing-fallback`, `duplicate-declaration`, `duplicate-option-name`,
`bad-escape`, `parse-error` and `missing-syntax`.

### Oracle check

On 2026-12-18 the evaluator was compared once with messageformat 4.1.0 (Apache-2.0). messageformat is only the
reference and is not a dependency. The input was all 5,298 `MessagePattern` rows of itonami `origin/main`
`7137387`, each with 4 argument sets. All 21,192 of 21,192 results were identical (`bidiIsolation: none`, TZ=UTC and
TZ=Asia/Tokyo). The edge-case probes differ in only one case. In right-to-left locales the evaluator adds isolation
marks, as tagengo.ts does.

## Example queries (test fixture)

```sql
SELECT LOWER('İSTANBUL', 'tr-TR') AS tr, LOWER('İSTANBUL') AS root, UPPER('straße', 'de-DE') AS de
-- [{"tr":"istanbul","root":"i̇stanbul","de":"STRASSE"}]

SELECT FORMAT_MESSAGE(pattern, languageTag, 'count', 1234) AS text, languageTag
FROM MessagePattern
WHERE messageId = 'shell.bots.count' AND LOCALE_FALLBACK_RANK(languageTag, 'ja-JP') IS NOT NULL
ORDER BY LOCALE_FALLBACK_RANK(languageTag, 'ja-JP') LIMIT 1
-- [{"text":"Bot 1,234 件","languageTag":"ja-JP"}]

-- fr-FR has no row: falls back to English
SELECT FORMAT_MESSAGE(pattern, languageTag, 'count', 1) AS text, languageTag
FROM MessagePattern
WHERE messageId = 'shell.bots.count' AND LOCALE_FALLBACK_RANK(languageTag, 'fr-FR') IS NOT NULL
ORDER BY LOCALE_FALLBACK_RANK(languageTag, 'fr-FR') LIMIT 1
-- [{"text":"1 bot","languageTag":"en-US"}]

SELECT FORMAT_MESSAGE(pattern, languageTag, 'position', 22) AS text
FROM MessagePattern WHERE patternKey = 'shell.queue.position@en-US'
-- [{"text":"22nd in the queue"}]

SELECT FORMAT_MESSAGE(pattern, languageTag, 'date', '2026-12-18') AS text
FROM MessagePattern WHERE patternKey = 'shell.audit.recordedOn@ja-JP'
-- [{"text":"2026年12月18日 に記録"}]

SELECT (SELECT FORMAT_MESSAGE(pattern, languageTag) FROM MessagePattern
        WHERE messageId = 'no.such.message'
        ORDER BY LOCALE_FALLBACK_RANK(languageTag, 'ja-JP') LIMIT 1) AS text
-- [{"text":null}]

SELECT text, languageTag FROM LocalizedText
WHERE subjectRef = 'fixture:subject' AND field = 'title'
  AND VALID_AT(validFrom, validTo, '2026-12-18T00:00:00Z')
  AND LOCALE_FALLBACK_RANK(languageTag, 'fr-FR') IS NOT NULL
ORDER BY LOCALE_FALLBACK_RANK(languageTag, 'fr-FR'), languageTag LIMIT 1
-- [{"text":"Title","languageTag":"en-US"}]
```

## Limitations

- **No COLLATE.** There is no `COLLATE` and no locale-aware `ORDER BY`. Utf8 still sorts in code-point order.
  `Intl.Collator` has no sort key, and the ORDER BY paths (`orderAndSlice`, window and set-operation orders) compare
  with `compareValues`. A follow-up would wire an `ORDER BY … COLLATE 'tag'` clause through those paths.
- **Named arguments are name/value pairs.** `MAP` and `NAMED_STRUCT` arguments are not accepted.
- **Intl output depends on Node's ICU data.** Locale formatting (numbers, dates and plural rules) comes from the ICU
  data bundled with Node, so a new CLDR release can change it. The CI matrix (Node 22 and 24) runs the same tests.
