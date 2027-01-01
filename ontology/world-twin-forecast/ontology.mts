import {
  defineCreateObjectAction,
  defineLink,
  defineObject,
} from "@osdk/maker";
import {
  WORLD_TWIN_CID_REGEX,
  WORLD_TWIN_DOMAINS,
  WORLD_TWIN_EPISTEMIC_STATUSES,
  WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA,
  WORLD_TWIN_FORECAST_SCHEMA,
  WORLD_TWIN_MODEL_KINDS,
  WORLD_TWIN_OUTCOME_RESULTS,
  WORLD_TWIN_OUTCOME_SCHEMA,
  WORLD_TWIN_SCORED_BY_REGEX,
  WORLD_TWIN_SHA256_REGEX,
  WORLD_TWIN_SNAPSHOT_SCHEMA,
  WORLD_TWIN_STORAGE_BACKENDS,
} from "./policy.mts";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const dbl = () => ({ type: "double" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
  otherValueAllowed: false,
});

const staticStr = (string: string) => ({
  type: "staticValue" as const,
  staticValue: { type: "string" as const, string },
});
const staticInt = (integer: number) => ({
  type: "staticValue" as const,
  staticValue: { type: "integer" as const, integer },
});
const staticDbl = (value: number) => ({
  type: "staticValue" as const,
  staticValue: { type: "double" as const, double: value },
});
const staticBool = (boolean: boolean) => ({
  type: "staticValue" as const,
  staticValue: { type: "boolean" as const, boolean },
});

type IrValue =
  | { type: "parameterId"; parameterId: string }
  | ReturnType<typeof staticStr>
  | ReturnType<typeof staticInt>
  | ReturnType<typeof staticDbl>
  | ReturnType<typeof staticBool>;

const param = (parameterId: string): IrValue => ({ type: "parameterId", parameterId });
const cmp = (operator: string, left: IrValue, right: IrValue) =>
  ({ type: "comparison", comparison: { operator, left, right } }) as never;
const notCond = (condition: unknown) =>
  ({ type: "not", not: { condition } }) as never;
const orCond = (conditions: unknown[]) =>
  ({ type: "or", or: { conditions } }) as never;
const rule = (condition: unknown, failureMessage: string) =>
  ({ condition, displayMetadata: { failureMessage, typeClasses: [] } }) as never;

// Reusable fail-closed URL patterns (every pattern strictly <= 200 chars, no lookaheads).
const URL_SHAPED_RE = ".*://.*";
// A name whose last label is no number, or a dotted IPv4 address. An ontology rule sees the text and can call nothing, so
// these patterns stand beside src/private-host.mts; test/private-host.test.mts asks both about the same hosts.
const HTTPS_PUBLIC_SYNTAX_RE = "https://(([A-Za-z0-9_-]+\\.)+[A-Za-z][A-Za-z0-9-]*|(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3})(:[0-9]+)?([/?#][^\\s]*)?";
const SSRF_HOST_RE = "https://([Ll][Oo][Cc][Aa][Ll][Hh][Oo][Ss][Tt]|\\[|[^/:]*\\.([Ll][Oo][Cc][Aa][Ll]|[Ii][Nn][Tt][Ee][Rr][Nn][Aa][Ll]|[Ll][Oo][Cc][Aa][Ll][Hh][Oo][Ss][Tt]))(:|/|\\?|$).*";
const SSRF_IPV4_RE = "https://((0|10|127|22[4-9]|2[3-9][0-9])\\.[0-9]+|169\\.254|192\\.168|172\\.(1[6-9]|2[0-9]|3[01])|100\\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))(\\.[0-9]+)+([:/?#].*)?";
const GFTD_HOST_RE = "https://([^/]*\\.)?[Gg][Ff][Tt][Dd]\\..*";
const NON_WHITESPACE_RE = ".*\\S.*";
const NON_EMPTY_ARRAY_RE = "\\s*\\[\\s*[^\\]\\s][\\s\\S]*\\]\\s*";

function urlGuardRules(parameterId: string, label: string, onlyWhenUrlShaped: boolean) {
  const httpsCheck = onlyWhenUrlShaped
    ? orCond([notCond(cmp("MATCHES", param(parameterId), staticStr(URL_SHAPED_RE))), cmp("MATCHES", param(parameterId), staticStr(HTTPS_PUBLIC_SYNTAX_RE))])
    : orCond([notCond(cmp("MATCHES", param(parameterId), staticStr(".*"))), cmp("MATCHES", param(parameterId), staticStr(HTTPS_PUBLIC_SYNTAX_RE))]);
  return [
    rule(httpsCheck, `https-only-${label}: ${parameterId} must use public https:// without userinfo`),
    rule(notCond(cmp("MATCHES", param(parameterId), staticStr(SSRF_HOST_RE))), `ssrf-host-blocked-${label}: ${parameterId} must not target localhost, .local, .internal, or IPv6 literals`),
    rule(notCond(cmp("MATCHES", param(parameterId), staticStr(SSRF_IPV4_RE))), `ssrf-ipv4-blocked-${label}: ${parameterId} must not target private, loopback, metadata, or CGNAT IPv4 ranges`),
    rule(notCond(cmp("MATCHES", param(parameterId), staticStr(GFTD_HOST_RE))), `gftd-host-blocked-${label}: ${parameterId} must not target *.gftd.* hosts`),
  ];
}

// ── 4 Canonical ObjectTypes ──────────────────────────────────────────────────
// No modify or delete actions are defined: snapshots, forecasts, outcomes and
// feedback proposals are strictly append-only immutable ledger records.

export const worldTwinSnapshot = defineObject({
  apiName: "WorldTwinSnapshot",
  displayName: "World Twin Snapshot",
  pluralDisplayName: "World Twin Snapshots",
  description: "Content-addressed world twin snapshot metadata (fullTextBytesHeld=0, piiExcluded=true, Backblaze B2 or local-fixture only).",
  primaryKeyPropertyApiName: "snapshotId",
  titlePropertyApiName: "snapshotId",
  properties: {
    snapshotId: str(),
    domain: str(),
    sourceId: str(),
    sourceUrl: str(),
    observedAt: ts(),
    validFrom: ts(),
    validTo: ts(),
    epistemicStatus: str(),
    provenanceCid: str(),
    sha256Digest: str(),
    rowCount: int(),
    fullTextBytesHeld: int(),
    piiExcluded: bool(),
    storageBackend: str(),
    schemaVersion: str(),
  },
});

export const twinForecastRecord = defineObject({
  apiName: "TwinForecastRecord",
  displayName: "Twin Forecast Record",
  pluralDisplayName: "Twin Forecast Records",
  description: "Append-only immutable frozen forecast bound to a snapshot, run, falsifiers array, premises and seed digest.",
  primaryKeyPropertyApiName: "forecastId",
  titlePropertyApiName: "forecastId",
  properties: {
    forecastId: str(),
    snapshotId: str(),
    runId: str(),
    question: str(),
    modelKind: str(),
    horizonDays: int(),
    predictedProbability: dbl(),
    predictedValue: dbl(),
    lowerBound: dbl(),
    upperBound: dbl(),
    falsifiersJson: str(),
    premisesJson: str(),
    seedDigest: str(),
    createdAt: ts(),
    frozen: bool(),
    schemaVersion: str(),
  },
});

export const twinOutcomeObservation = defineObject({
  apiName: "TwinOutcomeObservation",
  displayName: "Twin Outcome Observation",
  pluralDisplayName: "Twin Outcome Observations",
  description: "Append-only immutable outcome observation distinguishing person: human scoring from observer: automated verifiable feed observations. seedReplaced is always false.",
  primaryKeyPropertyApiName: "outcomeId",
  titlePropertyApiName: "outcomeId",
  properties: {
    outcomeId: str(),
    forecastId: str(),
    scoredBy: str(),
    result: str(),
    realizedValue: dbl(),
    sourceRef: str(),
    sourceDigest: str(),
    observedAt: ts(),
    seedReplaced: bool(),
    schemaVersion: str(),
  },
});

export const forecastErrorFeedbackProposal = defineObject({
  apiName: "ForecastErrorFeedbackProposal",
  displayName: "Forecast Error Feedback Proposal",
  pluralDisplayName: "Forecast Error Feedback Proposals",
  description: "Append-only negative-feedback proposal computed from Brier score and 5-band calibration bias. Always proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true.",
  primaryKeyPropertyApiName: "proposalId",
  titlePropertyApiName: "proposalId",
  properties: {
    proposalId: str(),
    scope: str(),
    generatedAt: ts(),
    snapshotDigest: str(),
    scoredCount: int(),
    missCount: int(),
    openCount: int(),
    brierScore: dbl(),
    calibrationBiasJson: str(),
    meanError: dbl(),
    recommendedAction: str(),
    inputsDigest: str(),
    proposalOnly: bool(),
    grantsAuthority: bool(),
    executionEnabled: bool(),
    requiresOwner: bool(),
    schemaVersion: str(),
  },
});

// ── 2 LinkTypes (4 directed links in compiled model) ─────────────────────────

export const snapshotForecasts = defineLink({
  apiName: "snapshot-forecasts",
  one: {
    object: worldTwinSnapshot,
    metadata: { apiName: "forecasts" },
  },
  toMany: {
    object: twinForecastRecord,
    metadata: { apiName: "snapshot" },
  },
  manyForeignKeyProperty: "snapshotId",
});

export const forecastOutcomes = defineLink({
  apiName: "forecast-outcomes",
  one: {
    object: twinForecastRecord,
    metadata: { apiName: "outcomes" },
  },
  toMany: {
    object: twinOutcomeObservation,
    metadata: { apiName: "forecast" },
  },
  manyForeignKeyProperty: "forecastId",
});

// ── 4 Fail-Closed VALIDATE_ONLY Create Actions ───────────────────────────────

export const ingestWorldTwinSnapshot = defineCreateObjectAction({
  objectType: worldTwinSnapshot,
  apiName: "ingest-world-twin-snapshot",
  displayName: "Ingest World Twin Snapshot",
  description: "VALIDATE_ONLY snapshot registration enforcing fullTextBytesHeld=0, piiExcluded=true, valid sha256Digest, and public HTTPS non-SSRF URLs.",
  primaryKeyOption: "userInput",
  excludedProperties: ["schemaVersion"],
  nonParameterMappings: {
    schemaVersion: staticStr(WORLD_TWIN_SNAPSHOT_SCHEMA),
  },
  parameterConfiguration: {
    snapshotId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    domain: { required: true, allowedValues: oneOf(WORLD_TWIN_DOMAINS) },
    sourceId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    sourceUrl: { required: false },
    observedAt: { required: true },
    validFrom: { required: true },
    validTo: { required: false },
    epistemicStatus: { required: true, allowedValues: oneOf(WORLD_TWIN_EPISTEMIC_STATUSES) },
    provenanceCid: { required: true, allowedValues: { type: "text", minLength: 11, regex: WORLD_TWIN_CID_REGEX } },
    sha256Digest: { required: true, allowedValues: { type: "text", minLength: 64, regex: WORLD_TWIN_SHA256_REGEX } },
    rowCount: { required: true, allowedValues: { type: "range", min: staticInt(0) } },
    fullTextBytesHeld: { required: true },
    piiExcluded: { required: true },
    storageBackend: { required: true, allowedValues: oneOf(WORLD_TWIN_STORAGE_BACKENDS) },
  },
  actionLevelValidation: [
    rule(cmp("EQUALS", param("fullTextBytesHeld"), staticInt(0)), "full-text-prohibited: fullTextBytesHeld must be 0"),
    rule(cmp("EQUALS", param("piiExcluded"), staticBool(true)), "pii-exclusion-required: piiExcluded must be true"),
    rule(cmp("MATCHES", param("snapshotId"), staticStr(NON_WHITESPACE_RE)), "snapshot-id-required: snapshotId must be non-empty"),
    rule(cmp("MATCHES", param("sourceId"), staticStr(NON_WHITESPACE_RE)), "source-id-required: sourceId must be non-empty"),
    ...urlGuardRules("sourceUrl", "source-url", false),
    ...urlGuardRules("sourceId", "source-id", true),
  ],
});

export const freezeTwinForecast = defineCreateObjectAction({
  objectType: twinForecastRecord,
  apiName: "freeze-twin-forecast",
  displayName: "Freeze Twin Forecast",
  description: "VALIDATE_ONLY append-only creation of a frozen forecast. Rejects duplicate forecastId, empty falsifiers, missing runId/snapshotId, and frozen=false overrides.",
  primaryKeyOption: "userInput",
  excludedProperties: ["frozen", "schemaVersion"],
  nonParameterMappings: {
    frozen: staticBool(true),
    schemaVersion: staticStr(WORLD_TWIN_FORECAST_SCHEMA),
  },
  parameterConfiguration: {
    forecastId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    snapshotId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    runId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    question: { required: true, allowedValues: { type: "text", minLength: 1 } },
    modelKind: { required: true, allowedValues: oneOf(WORLD_TWIN_MODEL_KINDS) },
    horizonDays: { required: true, allowedValues: { type: "range", min: staticInt(1) } },
    predictedProbability: { required: false, allowedValues: { type: "range", min: staticDbl(0), max: staticDbl(100) } },
    predictedValue: { required: false },
    lowerBound: { required: false },
    upperBound: { required: false },
    falsifiersJson: { required: true, allowedValues: { type: "text", minLength: 4 } },
    premisesJson: { required: true, allowedValues: { type: "text", minLength: 2 } },
    seedDigest: { required: true, allowedValues: { type: "text", minLength: 64, regex: WORLD_TWIN_SHA256_REGEX } },
    createdAt: { required: true },
  },
  actionLevelValidation: [
    rule(cmp("MATCHES", param("falsifiersJson"), staticStr(NON_EMPTY_ARRAY_RE)), "non-empty-falsifiers-required: falsifiersJson must be a non-empty JSON array"),
    rule(cmp("MATCHES", param("forecastId"), staticStr(NON_WHITESPACE_RE)), "forecast-id-required: forecastId must be non-empty"),
    rule(cmp("MATCHES", param("snapshotId"), staticStr(NON_WHITESPACE_RE)), "snapshot-id-required: snapshotId must be non-empty"),
    rule(cmp("MATCHES", param("runId"), staticStr(NON_WHITESPACE_RE)), "run-id-required: runId must be non-empty"),
    rule(cmp("MATCHES", param("question"), staticStr(NON_WHITESPACE_RE)), "question-required: question must be non-empty"),
  ],
});

export const recordTwinOutcome = defineCreateObjectAction({
  objectType: twinOutcomeObservation,
  apiName: "record-twin-outcome",
  displayName: "Record Twin Outcome",
  description: "VALIDATE_ONLY append-only outcome observation. Rejects duplicate outcomeId, seedReplaced=true, invalid scorer prefixes, invalid results, and missing or unsafe sourceRef.",
  primaryKeyOption: "userInput",
  excludedProperties: ["schemaVersion"],
  nonParameterMappings: {
    schemaVersion: staticStr(WORLD_TWIN_OUTCOME_SCHEMA),
  },
  parameterConfiguration: {
    outcomeId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    forecastId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    scoredBy: { required: true, allowedValues: { type: "text", minLength: 8, regex: WORLD_TWIN_SCORED_BY_REGEX } },
    result: { required: true, allowedValues: oneOf(WORLD_TWIN_OUTCOME_RESULTS) },
    realizedValue: { required: false },
    sourceRef: { required: true, allowedValues: { type: "text", minLength: 1 } },
    sourceDigest: { required: true, allowedValues: { type: "text", minLength: 64, regex: WORLD_TWIN_SHA256_REGEX } },
    observedAt: { required: true },
    seedReplaced: { required: true },
  },
  actionLevelValidation: [
    rule(cmp("EQUALS", param("seedReplaced"), staticBool(false)), "seed-immutable: seedReplaced must be false"),
    rule(cmp("MATCHES", param("outcomeId"), staticStr(NON_WHITESPACE_RE)), "outcome-id-required: outcomeId must be non-empty"),
    rule(cmp("MATCHES", param("forecastId"), staticStr(NON_WHITESPACE_RE)), "forecast-id-required: forecastId must be non-empty"),
    rule(cmp("MATCHES", param("sourceRef"), staticStr(NON_WHITESPACE_RE)), "source-ref-required: sourceRef must be non-empty"),
    ...urlGuardRules("sourceRef", "source-ref", true),
  ],
});

export const proposeNegativeFeedback = defineCreateObjectAction({
  objectType: forecastErrorFeedbackProposal,
  apiName: "propose-negative-feedback",
  displayName: "Propose Negative Feedback",
  description: "VALIDATE_ONLY append-only negative feedback proposal. Fixes proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true, and forbids zero-filling brierScore when scoredCount=0.",
  primaryKeyOption: "userInput",
  excludedProperties: ["proposalOnly", "grantsAuthority", "executionEnabled", "requiresOwner", "schemaVersion"],
  nonParameterMappings: {
    proposalOnly: staticBool(true),
    grantsAuthority: staticBool(false),
    executionEnabled: staticBool(false),
    requiresOwner: staticBool(true),
    schemaVersion: staticStr(WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA),
  },
  parameterConfiguration: {
    proposalId: { required: true, allowedValues: { type: "text", minLength: 1 } },
    scope: { required: true, allowedValues: { type: "text", minLength: 1 } },
    generatedAt: { required: true },
    snapshotDigest: { required: true, allowedValues: { type: "text", minLength: 64, regex: WORLD_TWIN_SHA256_REGEX } },
    scoredCount: { required: true, allowedValues: { type: "range", min: staticInt(0) } },
    missCount: { required: true, allowedValues: { type: "range", min: staticInt(0) } },
    openCount: { required: true, allowedValues: { type: "range", min: staticInt(0) } },
    brierScore: { required: false, allowedValues: { type: "range", min: staticDbl(0), max: staticDbl(1) } },
    calibrationBiasJson: { required: true, allowedValues: { type: "text", minLength: 2 } },
    meanError: { required: false },
    recommendedAction: { required: true, allowedValues: { type: "text", minLength: 1 } },
    inputsDigest: { required: true, allowedValues: { type: "text", minLength: 64, regex: WORLD_TWIN_SHA256_REGEX } },
  },
  actionLevelValidation: [
    rule(cmp("LESS_THAN_OR_EQUALS", param("missCount"), param("scoredCount")), "miss-count-exceeds-scored: missCount cannot exceed scoredCount"),
    rule(
      orCond([
        cmp("GREATER_THAN", param("scoredCount"), staticInt(0)),
        notCond(cmp("GREATER_THAN_OR_EQUALS", param("brierScore"), staticDbl(0.0))),
      ]),
      "brier-null-when-unscored: brierScore must be null when scoredCount is 0 (no zero-filling)",
    ),
    rule(cmp("MATCHES", param("proposalId"), staticStr(NON_WHITESPACE_RE)), "proposal-id-required: proposalId must be non-empty"),
    rule(cmp("MATCHES", param("scope"), staticStr(NON_WHITESPACE_RE)), "scope-required: scope must be non-empty"),
    rule(cmp("MATCHES", param("recommendedAction"), staticStr(NON_WHITESPACE_RE)), "recommended-action-required: recommendedAction must be non-empty"),
  ],
});
