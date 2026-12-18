// Yataverse Ontology SQL multilingual capability and its design decision (codex:ontology-sql-i18n).
//
// Otehon .mts ontology-as-code record. It describes the SQL capability; it grants no authority and changes no
// consent, hold or safety condition. test/ontology-sql-i18n-ontology.test.mts checks it against the engine
// (function names are registered, totals are recomputed from weights x scores, the winner is the top total).

export const SQL_I18N_SCOPE = 'codex:ontology-sql-i18n';

export type SqlI18nFunction = {
  name: string;
  signature: string;
  returns: 'Utf8' | 'Int32' | 'Bool';
  nulls: string;
  errors: string[];
  /** Foundry-strict Ontology SQL (`ontologyFunctions`) rejects Yataverse extensions with sql-unsupported-function. */
  foundryStrict: 'available' | 'one-argument-form-only' | 'rejected';
};

export const sqlI18nFunctions: SqlI18nFunction[] = [
  {
    name: 'LOWER', signature: 'LOWER(str [, languageTag])', returns: 'Utf8',
    nulls: 'NULL str or NULL languageTag gives NULL',
    errors: ['sql-invalid-argument (malformed BCP 47 tag)', 'sql-syntax-error (0 or more than 2 arguments)'],
    foundryStrict: 'one-argument-form-only',
  },
  {
    name: 'UPPER', signature: 'UPPER(str [, languageTag])', returns: 'Utf8',
    nulls: 'NULL str or NULL languageTag gives NULL',
    errors: ['sql-invalid-argument (malformed BCP 47 tag)', 'sql-syntax-error (0 or more than 2 arguments)'],
    foundryStrict: 'one-argument-form-only',
  },
  {
    name: 'FORMAT_MESSAGE', signature: 'FORMAT_MESSAGE(pattern, languageTag [, name, value]...)', returns: 'Utf8',
    nulls: 'NULL pattern or tag gives NULL; a missing or NULL variable, bad operand or unknown function gives NULL',
    errors: [
      'sql-invalid-message-pattern (MF2 syntax or data-model error, fail closed)',
      'sql-invalid-argument (malformed tag, non-string or repeated argument name)',
      'sql-syntax-error (fewer than 2 arguments or an unpaired name)',
      'output-size-exceeded (maxOutputBytes)',
    ],
    foundryStrict: 'rejected',
  },
  {
    name: 'LOCALE_FALLBACK_RANK', signature: 'LOCALE_FALLBACK_RANK(candidateTag, requestedTag [, defaultTag = ja-JP])', returns: 'Int32',
    nulls: 'NULL argument, malformed candidate or a candidate outside the chain gives NULL',
    errors: ['sql-invalid-argument (malformed requested or default tag)', 'sql-syntax-error (arity)'],
    foundryStrict: 'rejected',
  },
  {
    name: 'CANONICAL_LANGUAGE_TAG', signature: 'CANONICAL_LANGUAGE_TAG(tag)', returns: 'Utf8',
    nulls: 'NULL or malformed tag gives NULL', errors: ['sql-syntax-error (arity)'],
    foundryStrict: 'rejected',
  },
  {
    name: 'VALID_AT', signature: 'VALID_AT(validFrom, validTo, at)', returns: 'Bool',
    nulls: 'NULL at gives NULL; a NULL bound is open; the window is half-open [validFrom, validTo)',
    errors: ['sql-invalid-argument (a value that is not a timestamp)', 'sql-syntax-error (arity)'],
    foundryStrict: 'rejected',
  },
];

/** Fallback chain, the same as cloud-itonami/itonami src/lib/tagengo.ts negotiateLanguageTags for one requested tag. */
export const sqlI18nFallbackRanks = [
  { rank: 0, match: 'the requested tag exactly (canonical BCP 47)' },
  { rank: 1, match: 'the bare primary language of the requested tag' },
  { rank: 2, match: 'another region of the requested language' },
  { rank: 3, match: 'en' },
  { rank: 4, match: 'another English region (en-US)' },
  { rank: 5, match: 'the default tag (ja-JP)' },
  { rank: 6, match: 'another region of the default language' },
] as const;

export const sqlI18nMf2Subset = {
  syntax: 'Unicode MessageFormat 2 (LDML 48 message.abnf)',
  supported: [
    'simple messages (leading whitespace kept) and quoted patterns',
    'escapes \\\\ \\{ \\} \\|',
    '.input and .local declarations',
    '.match with one or more selectors, number-literal / quoted / unquoted keys and the * catch-all',
    'variable, literal and function-only expressions; options with literal or variable values',
    '@attributes (ignored) and markup {#x} {/x} {#x/} (formats to the empty string)',
    ':string (format and select)',
    ':number and :integer (select=plural|ordinal|exact, digit options, useGrouping, signDisplay)',
    ':date, :time, :datetime (LDML 48 draft; length/style options; UTC)',
    'bidi isolation (U+2068/U+2069) around placeholders only for right-to-left locales, as tagengo.ts',
  ],
  unsupported: [
    ':currency, :percent, :unit, :math, :offset, :test:* and custom functions (resolution error, NULL)',
    'u: options (u:id, u:locale, u:dir) are ignored',
    'formatToParts / markup output',
  ],
  oracle: {
    reference: 'messageformat 4.1.0 (Apache-2.0), run once locally, not a dependency',
    rows: 5298,
    cases: 21192,
    identical: 21192,
    source: 'cloud-itonami/itonami ontology/generated/tagengo-rows.json at origin/main 7137387 (2026-12-18)',
  },
} as const;

// --- DesignDecision (design-decision-policy.mts, criteria set design-default 2026-12-18.1) -------------------

export const designDefaultCriteria = [
  { id: 'verified-goal-throughput', weight: 4 },
  { id: 'reversibility', weight: 3 },
  { id: 'canonical-source-alignment', weight: 3 },
  { id: 'impact-containment', weight: 2 },
  { id: 'operational-simplicity', weight: 1 },
] as const;

type CriterionId = typeof designDefaultCriteria[number]['id'];
type Score = { criterionId: CriterionId; score: number; evidence: string };

export const sqlI18nDesignDecision = {
  decisionId: 'yataverse.sql-i18n.mf2-evaluator',
  handanScope: SQL_I18N_SCOPE,
  question: 'How should Yataverse Ontology SQL format MessagePattern (MF2) rows: an in-engine TypeScript MF2 subset evaluator, the messageformat 4.1.0 library inside the engine, or app-side formatting only?',
  criteriaSetId: 'design-default',
  criteriaSetVersion: '2026-12-18.1',
  requiresOwner: false,
  gateRoute: 'inside-existing-authority',
  chosenOptionId: 'a-ts-mf2-subset',
  options: [
    {
      id: 'a-ts-mf2-subset',
      title: 'Zero-dependency TypeScript MF2 subset evaluator in src/ontology-sql-mf2.mts',
      scores: [
        { criterionId: 'verified-goal-throughput', score: 9, evidence: 'formats all 5,298 canonical rows: 21,192 of 21,192 cases identical to messageformat 4.1.0; dates in UTC (deterministic)' },
        { criterionId: 'reversibility', score: 9, evidence: 'one new module and four extension-gated function names; LOWER/UPPER one-argument behaviour unchanged' },
        { criterionId: 'canonical-source-alignment', score: 8, evidence: 'same MF2 syntax and the tagengo.ts fallback chain; a documented subset, not the full registry' },
        { criterionId: 'impact-containment', score: 9, evidence: 'no new runtime dependency in the engine or the Worker bundle; Foundry-strict mode rejects the extensions' },
        { criterionId: 'operational-simplicity', score: 6, evidence: 'a parser to maintain; the oracle comparison is the regression check' },
      ] satisfies Score[],
    },
    {
      id: 'b-messageformat-in-engine',
      title: 'Embed messageformat 4.1.0 in the SQL engine',
      scores: [
        { criterionId: 'verified-goal-throughput', score: 7, evidence: 'full MF2, but :date follows the host time zone and :integer throws a TypeError on BigInt (probe 2026-12-18)' },
        { criterionId: 'reversibility', score: 8, evidence: 'removable dependency' },
        { criterionId: 'canonical-source-alignment', score: 10, evidence: 'the library the app uses' },
        { criterionId: 'impact-containment', score: 4, evidence: 'new external runtime dependency in the engine and Worker (owner gate 3 / KOTOBA-262 fails closed on new runtime dependencies); the functions module is zero-dependency' },
        { criterionId: 'operational-simplicity', score: 7, evidence: 'upstream maintains the parser' },
      ] satisfies Score[],
    },
    {
      id: 'c-app-side-only',
      title: 'Keep formatting in the app; SQL returns raw patterns',
      scores: [
        { criterionId: 'verified-goal-throughput', score: 2, evidence: 'does not meet the owner request: SQL cannot format or localize' },
        { criterionId: 'reversibility', score: 10, evidence: 'no change' },
        { criterionId: 'canonical-source-alignment', score: 6, evidence: 'rows stay canonical, but SQL results are not multilingual' },
        { criterionId: 'impact-containment', score: 10, evidence: 'no change' },
        { criterionId: 'operational-simplicity', score: 9, evidence: 'no change' },
      ] satisfies Score[],
    },
  ],
} as const;

// --- COLLATE / locale-aware ORDER BY (codex:ontology-sql-collate) ------------------------------------------

export const SQL_COLLATE_SCOPE = 'codex:ontology-sql-collate';

export const sqlCollateCapability = {
  syntax: "ORDER BY expr COLLATE <tag> [ASC|DESC] [NULLS FIRST|LAST], tag = 'ja-JP' | \"ja-JP\" | ja-JP",
  where: ['SELECT ORDER BY', 'set-operation ORDER BY (UNION / INTERSECT / EXCEPT)', 'window ORDER BY (ROW_NUMBER, RANK, DENSE_RANK, frames, peers)'],
  comparator: "Intl.Collator(tag, { usage: 'sort', sensitivity: 'variant' }) for two Utf8 keys; a collator tie between different strings falls back to code-point order",
  tagOptions: 'Unicode extension keys in the tag select ICU options: -u-co-<collation>, -u-kn-true (numeric), -u-kf-upper|lower (case first)',
  unchanged: 'NULL placement (NULLS FIRST/LAST and the default), numbers, timestamps, binary and mixed-type keys compare as before',
  errors: [
    'sql-invalid-language-tag (malformed BCP 47 tag, or a tag the runtime ICU data has no collation for, e.g. xx or und; fail closed)',
    'sql-unsupported-construct (COLLATE in Foundry-strict Ontology SQL)',
  ],
  foundryStrict: 'rejected',
} as const;

export const sqlCollateDesignDecision = {
  decisionId: 'yataverse.sql-i18n.order-by-collate',
  handanScope: SQL_COLLATE_SCOPE,
  question: 'How should Yataverse Ontology SQL sort Utf8 by locale: a native ORDER BY ... COLLATE clause wired through every ORDER BY path, a COLLATE(expr, tag) sort-key scalar function, or both?',
  criteriaSetId: 'design-default',
  criteriaSetVersion: '2026-12-18.1',
  requiresOwner: false,
  gateRoute: 'inside-existing-authority',
  chosenOptionId: 'a-order-by-collate-clause',
  options: [
    {
      id: 'a-order-by-collate-clause',
      title: 'Native ORDER BY expr COLLATE tag: the collator is part of the compiled ORDER BY spec',
      scores: [
        { criterionId: 'verified-goal-throughput', score: 9, evidence: 'exact ICU order in orderAndSlice (sort and top-N heap), window sorts, peers and RANGE frames, and set-operation orders; tests for ja-JP, en-US, de-DE, sv-SE, tr-TR' },
        { criterionId: 'reversibility', score: 8, evidence: 'one optional field on the ORDER BY spec; a query without COLLATE takes the previous code path' },
        { criterionId: 'canonical-source-alignment', score: 8, evidence: 'SQL-standard / Spark 4 COLLATE postfix in ORDER BY with the BCP 47 tags that LOWER/UPPER and FORMAT_MESSAGE use; Spark collation names (UNICODE_CI) are not accepted' },
        { criterionId: 'impact-containment', score: 9, evidence: 'no dependency; Foundry-strict mode rejects COLLATE; the index-order fast path is skipped for a collated key' },
        { criterionId: 'operational-simplicity', score: 7, evidence: 'one comparator threaded through compareSortVal' },
      ] satisfies Score[],
    },
    {
      id: 'b-sort-key-function',
      title: 'COLLATE(expr, tag) scalar returning a sort key; ORDER BY compares keys with compareValues',
      scores: [
        { criterionId: 'verified-goal-throughput', score: 3, evidence: 'Intl.Collator exposes no sort key (ICU getSortKey is not in JS or workerd); an emulated key disagrees with the collator' },
        { criterionId: 'reversibility', score: 9, evidence: 'one function name' },
        { criterionId: 'canonical-source-alignment', score: 4, evidence: 'not the standard COLLATE syntax' },
        { criterionId: 'impact-containment', score: 7, evidence: 'no ORDER BY change, but key bytes would leak into result columns' },
        { criterionId: 'operational-simplicity', score: 5, evidence: 'a hand-maintained key table per locale' },
      ] satisfies Score[],
    },
    {
      id: 'c-both',
      title: 'Both the ORDER BY clause and the sort-key function',
      scores: [
        { criterionId: 'verified-goal-throughput', score: 9, evidence: 'the clause gives the exact order; the function adds nothing exact' },
        { criterionId: 'reversibility', score: 7, evidence: 'two surfaces to retract' },
        { criterionId: 'canonical-source-alignment', score: 7, evidence: 'two spellings with different results' },
        { criterionId: 'impact-containment', score: 7, evidence: 'the function can disagree with the clause' },
        { criterionId: 'operational-simplicity', score: 4, evidence: 'two implementations' },
      ] satisfies Score[],
    },
  ],
} as const;

type DecisionLike = { options: readonly { id: string; scores: readonly { criterionId: string; score: number }[] }[] };

export function designDecisionTotals(decision: DecisionLike = sqlI18nDesignDecision) {
  const weight = new Map<string, number>(designDefaultCriteria.map(c => [c.id, c.weight]));
  return decision.options.map(option => ({
    optionId: option.id,
    total: option.scores.reduce((sum, s) => sum + (weight.get(s.criterionId) ?? 0) * s.score, 0),
  })).sort((a, b) => b.total - a.total);
}

// --- Implementation and deployment evidence (codex:ontology-spec-design-refresh, item 1322) ------------------
//
// Observed facts only. A deployment record grants no authority; rollback stays the previous Worker version.

export type SqlI18nImplementation = {
  decisionId: string;
  chosenOptionId: string;
  pr: string;
  mergeCommit: string;
  modules: string[];
  tests: string[];
};

export const sqlI18nImplementations: SqlI18nImplementation[] = [
  {
    decisionId: 'yataverse.sql-i18n.mf2-evaluator',
    chosenOptionId: 'a-ts-mf2-subset',
    pr: 'network-awai/app-itonami-yataverse#442',
    mergeCommit: '0fb32284',
    modules: ['src/ontology-sql-mf2.mts', 'src/ontology-sql-functions.mts'],
    tests: ['test/ontology-sql-i18n.test.mts', 'test/ontology-sql-i18n-ontology.test.mts'],
  },
  {
    decisionId: 'yataverse.sql-i18n.order-by-collate',
    chosenOptionId: 'a-order-by-collate-clause',
    pr: 'network-awai/app-itonami-yataverse#443',
    mergeCommit: 'd4733ddc',
    modules: ['src/ontology-sql-collation.mts', 'src/ontology-sql.mts'],
    tests: ['test/ontology-sql-collate.test.mts', 'test/ontology-sql-i18n-ontology.test.mts'],
  },
];

export const sqlI18nDeployment = {
  status: 'deployed',
  worker: 'yataverse-bytes',
  workerVersionId: '6f0d2406-8619-448e-9d13-3342bf7dfcbe',
  rollbackVersionId: '9f921ffb',
  includesCommit: 'd4733ddc',
  endpoint: 'POST https://yataverse.com/ontology/sql',
  observedAt: '2026-12-18',
  evidence: ['Bot item 1320 (deploy and live probes)', 'Bot item 1322 (live re-probe)'],
  publicLimits: { maxQueryBytes: 8192, maxScanRows: 20000, maxResultRows: 10000, maxOutputBytes: 4194304, timeoutMs: 20000 },
  liveProbes: [
    { query: "ORDER BY x COLLATE 'ja-JP' over か あいうえお アイウエオ 漢字 a カ", result: 'a, あいうえお, アイウエオ, か, カ, 漢字' },
    { query: "ORDER BY x COLLATE 'en-US' over b A a é e", result: 'a, A, b, e, é' },
    { query: "ORDER BY x COLLATE 'sv-SE' over ö z a", result: 'a, z, ö' },
    { query: "ORDER BY x COLLATE 'de-DE' over ö z a", result: 'a, ö, z' },
    { query: "ORDER BY x COLLATE 'en-US' DESC NULLS FIRST over b NULL a", result: 'NULL, b, a' },
    { query: "ORDER BY x COLLATE 'xx'", result: 'HTTP 400 sql-invalid-language-tag' },
    { query: "LOWER('İSTANBUL', 'tr-TR')", result: 'istanbul' },
    { query: "FORMAT_MESSAGE('{$n :integer} 件', 'ja-JP', 'n', 1234)", result: '1,234 件' },
  ],
} as const;

/** Closed gaps: kept so the history of the capability stays readable. */
export const sqlI18nResolvedGaps = [
  {
    gap: 'No locale-aware sort: Utf8 ORDER BY was code-point order only.',
    resolvedBy: 'ORDER BY expr COLLATE tag (sqlCollateDesignDecision, network-awai/app-itonami-yataverse#443, d4733ddc)',
    deployedIn: '6f0d2406-8619-448e-9d13-3342bf7dfcbe',
  },
] as const;

/** Open gaps and honest limitations of the deployed capability. */
export const sqlI18nGaps = [
  'COLLATE is accepted only in ORDER BY (SELECT, set operation and window). Comparisons (=, <, IN), GROUP BY, DISTINCT, MIN/MAX and joins stay code-point / exact; there is no COLLATE(expr, tag) sort-key function because Intl.Collator has no sort key.',
  'Intl.Collator compares at most at the tertiary level: ICU ja separates hiragana and katakana only at the quaternary level, so あ/ア tie and the code-point tie-break sorts hiragana first.',
  'Foundry-strict Ontology SQL rejects the Yataverse extensions: the four functions (sql-unsupported-function), two-argument LOWER/UPPER (sql-syntax-error) and COLLATE (sql-unsupported-construct).',
  'MESSAGE_FORMAT(messageId, ...) is not a scalar function: a scalar cannot read a table. The catalog stays in the MessagePattern table the query provides; resolve with WHERE messageId = ... ORDER BY LOCALE_FALLBACK_RANK(...) LIMIT 1 or a scalar subquery.',
  'Named arguments are name/value pairs; MAP and NAMED_STRUCT arguments are not accepted.',
];
