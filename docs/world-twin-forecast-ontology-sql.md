# World Twin Forecast & Negative Feedback in Yataverse Ontology SQL

Schema namespace: `world-twin-forecast` (`ri.ontology.yataverse.ontology.world-twin-forecast`, Handan scope `codex:AWAI-3961`, umbrella `AWAI-4699`, related `AWAI-3955`, `AWAI-4567`, `AWAI-4584`, `AWAI-4634`, `AWAI-4670`, `JUN-1876`, `item:1600`).

This ontology is an append-only, read-only-queried forecast and negative-feedback ledger modeled on the `arbitrage-trade` (`docs/arbitrage-trade-ontology-sql.md`) and `value-chain` (`docs/ontology-value-chain-sql.md`) patterns. It compiles from `@osdk/maker` source (`ontology/world-twin-forecast/ontology.mts`) into `src/osdk/fixtures/world-twin-forecast.model.json`, with generated TypeScript SDK bindings under `osdk/generated/world-twin-forecast/`.

## Core Invariants

- **`Data != Authority`**: Every query output carries `dataEqualsAuthority: false`. Every `ForecastErrorFeedbackProposal` fixes `proposalOnly: true`, `grantsAuthority: false`, `executionEnabled: false`, and `requiresOwner: true` as non-overridable static mappings. Applying any model, prior, or seed update strictly requires an owner decision outside this ontology.
- **Append-only immutability**: Only `defineCreateObjectAction` actions exist (zero modify or delete actions). Duplicate primary keys fail closed with `ObjectAlreadyExists` (HTTP 409) in `validateWorldTwinAction` and on any store commit (resident-server HTTP `VALIDATE_ONLY` performs parameter and submission-criteria validation without running `store.commit` for create-only actions).
- **Miss retention (`shown === frozen`)**: `listTwinForecastsWithOutcomes` uses `LEFT JOIN` over all `frozen = true` forecasts and never filters out `miss`, `cannot-tell`, or unscored `open` forecasts.
- **Null-not-zero**: When `scoredCount === 0` or `brierSampleCount === 0`, `brierScore`, `hitRate`, `meanProbabilityBias`, `meanNumericError`, and `meanError` are strictly `null` (never `0`). Empty calibration bands return `count: 0`, `meanPredicted: null`, `realizedRate: null`, and `bias: null`. `propose-negative-feedback` rejects `brierScore: 0` when `scoredCount === 0`.
- **Scorer attribution**: `TwinOutcomeObservation.scoredBy` must match `^(person|observer):[^\s]+$`, separating human scoring (`person:`) from automated verifiable feed observations (`observer:`).
- **Seed immutability**: `TwinOutcomeObservation.seedReplaced` must be `false`. SQL scoring queries also enforce `o.seedReplaced = false` defensively.
- **Green-Cross & Backblaze B2 hygiene**: `WorldTwinSnapshot` enforces `fullTextBytesHeld === 0`, `piiExcluded === true`, valid `sha256Digest` and CIDv1 `provenanceCid`, `storageBackend` in `backblaze-b2 | local-fixture` (`r2Used: false`), and public HTTPS non-SSRF URLs (rejecting `http://`, `ftp://`, `file://`, userinfo, localhost, `.local`, `.internal`, private/loopback/metadata/CGNAT IPv4, IPv6 literals, and `*.gftd.*` hosts).
- **`VALIDATE_ONLY` enforcement**: All 4 actions are registered in `src/osdk/registry.json` with resident mode `validate-only`; `VALIDATE_AND_EXECUTE` and batch apply are refused with HTTP 400 `ActionNotPermitted`.

## Canonical ObjectTypes (4) and Links (2)

| ObjectType | Primary Key | Schema Version | Role |
| --- | --- | --- | --- |
| `WorldTwinSnapshot` | `snapshotId` | `awai.world-twin.snapshot.v1` | Content-addressed snapshot metadata (`domain` in `geo \| registry \| maritime \| aviation \| weather \| market \| knowledge \| world-dynamics`, `epistemicStatus` in `observed \| hypothesis \| confirmed \| unknown`, `fullTextBytesHeld = 0`, `piiExcluded = true`, `storageBackend` in `backblaze-b2 \| local-fixture`) |
| `TwinForecastRecord` | `forecastId` | `awai.world-twin.forecast.v1` | Immutable frozen forecast (`frozen = true`, `modelKind` in `sd \| abm \| timeseries \| paper`, `horizonDays >= 1`, nullable `predictedProbability` `[0..100]`, nullable `predictedValue`/`lowerBound`/`upperBound`, non-empty `falsifiersJson`, `premisesJson`, `seedDigest`) |
| `TwinOutcomeObservation` | `outcomeId` | `awai.world-twin.outcome.v1` | Immutable outcome (`scoredBy` `^person:` or `^observer:`, `result` in `hit \| miss \| cannot-tell`, nullable `realizedValue`, `sourceRef`, `sourceDigest`, `seedReplaced = false`) |
| `ForecastErrorFeedbackProposal` | `proposalId` | `awai.world-twin.feedback-proposal.v1` | Negative-feedback proposal (`scoredCount`, `missCount`, `openCount`, nullable `brierScore`, 5-band `calibrationBiasJson`, nullable `meanError`, `recommendedAction`, `inputsDigest`, static `proposalOnly=true`, `grantsAuthority=false`, `executionEnabled=false`, `requiresOwner=true`) |

Links (4 directed edges in the compiled model):

- `snapshot-forecasts`: `WorldTwinSnapshot` (`forecasts`) <-> `TwinForecastRecord` (`snapshot`) via `snapshotId`.
- `forecast-outcomes`: `TwinForecastRecord` (`outcomes`) <-> `TwinOutcomeObservation` (`forecast`) via `forecastId`.

## Fail-Closed Actions (4, `VALIDATE_ONLY`)

- `ingest-world-twin-snapshot`: enforces `fullTextBytesHeld === 0`, `piiExcluded === true`, valid CIDv1 `provenanceCid`, valid `sha256Digest`, `storageBackend` in `backblaze-b2 | local-fixture`, non-empty identifiers, and public HTTPS non-SSRF non-`*.gftd.*` URLs.
- `freeze-twin-forecast`: fixes `frozen = true` (not exposed as a parameter), enforces non-empty `falsifiersJson` array, `horizonDays >= 1`, `predictedProbability` in `[0, 100]`, valid `seedDigest`, and non-empty `forecastId`/`snapshotId`/`runId`/`question`. Defense-in-depth validator also parses `falsifiersJson` as JSON and checks `lowerBound <= upperBound`.
- `record-twin-outcome`: enforces `seedReplaced === false`, `scoredBy` prefix `person:` or `observer:`, `result` in `hit | miss | cannot-tell`, valid `sourceDigest`, and non-empty non-SSRF `sourceRef`.
- `propose-negative-feedback`: fixes `proposalOnly = true`, `grantsAuthority = false`, `executionEnabled = false`, `requiresOwner = true` (none exposed as parameters), enforces `missCount <= scoredCount`, forbids zero-filling `brierScore` when `scoredCount === 0`, and validates `snapshotDigest`/`inputsDigest`.

## Read-only Ontology SQL Functions (5)

| Function | Parameters | Formula / Behavior |
| --- | --- | --- |
| `listWorldTwinSnapshots` | `@domain = 'all'` | Lists snapshots with computed `greenCrossCompliant` flag and `dataEqualsAuthority = false` |
| `listTwinForecastsWithOutcomes` | `@domain = 'all'` | `LEFT JOIN` keeping all `frozen = true` forecasts (including `miss`, `cannot-tell`, and `open`), `scorerKind` (`person \| observer \| null`), `brierContribution`, `numericError` |
| `computeForecastAccuracyAndBrier` | `@domain = 'all'` | `brierScore = AVG((p/100 - y)^2)` rounded to 6 decimals (`y = 1` for `hit`, `0` for `miss`); `null` when `brierSampleCount = 0` |
| `computeCalibrationBands` | `@domain = 'all'` | 5 fixed bands (`0-20`, `20-40`, `40-60`, `60-80`, `80-100`) with `count`, `hitCount`, `missCount`, `meanPredicted` (`p/100`), `realizedRate`, and `bias` (`meanPredicted - realizedRate`); `null` when empty |
| `deriveNegativeFeedbackProposals` | `@scope = 'codex:AWAI-3961'`, `@domain = 'all'` | Deterministic rollup + 5-band JSON `calibrationBiasJson` + `recommendedAction` + `inputsDigest` with static `proposalOnly=true`, `grantsAuthority=false`, `executionEnabled=false`, `requiresOwner=true` |

## Example Saved Ontology SQL Queries

### 1. Miss-retaining forecast ledger

```sql
SELECT
  f.forecastId,
  s.domain,
  f.modelKind,
  f.predictedProbability,
  COALESCE(o.result, 'open') AS outcomeStatus,
  o.scoredBy,
  FALSE AS dataEqualsAuthority
FROM TwinForecastRecord f
LEFT JOIN WorldTwinSnapshot s ON s.snapshotId = f.snapshotId
LEFT JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId AND o.seedReplaced = false
WHERE f.frozen = true
ORDER BY f.createdAt ASC, f.forecastId ASC
```

### 2. Accuracy and Brier score (null when unscored)

```sql
SELECT
  COUNT(*) AS frozenCount,
  COALESCE(SUM(CASE WHEN o.result IN ('hit', 'miss') THEN 1 ELSE 0 END), 0) AS scoredCount,
  COALESCE(SUM(CASE WHEN o.result = 'miss' THEN 1 ELSE 0 END), 0) AS missCount,
  COALESCE(SUM(CASE WHEN o.result IS NULL THEN 1 ELSE 0 END), 0) AS openCount,
  CASE
    WHEN COALESCE(SUM(CASE WHEN o.result IN ('hit', 'miss') AND f.predictedProbability IS NOT NULL THEN 1 ELSE 0 END), 0) = 0
    THEN NULL
    ELSE ROUND(AVG(CASE WHEN o.result IN ('hit', 'miss') AND f.predictedProbability IS NOT NULL
      THEN POWER((f.predictedProbability / 100.0) - CASE WHEN o.result = 'hit' THEN 1.0 ELSE 0.0 END, 2)
      ELSE NULL END), 6)
  END AS brierScore,
  FALSE AS dataEqualsAuthority
FROM TwinForecastRecord f
LEFT JOIN TwinOutcomeObservation o ON o.forecastId = f.forecastId AND o.seedReplaced = false
WHERE f.frozen = true
```

### 3. Green-Cross snapshot audit

```sql
SELECT snapshotId, domain, storageBackend, fullTextBytesHeld, piiExcluded, sha256Digest,
       FALSE AS dataEqualsAuthority
FROM WorldTwinSnapshot
ORDER BY observedAt DESC, snapshotId ASC
```

## Fixtures & Verification

Test fixtures in `WORLD_TWIN_FIXTURE_DATA` (`src/world-twin-forecast-ontology.mts`) are explicitly labeled `fixture` (`storageBackend: 'local-fixture'`, `liveTelemetry: false`) and modeled on `chikyu-kukan` (`geo`), `shijo-chishiki` (`market`), and `world-dynamics` (`world-dynamics`, pinning `models.json` SHA-256 `ea31030dba16dfe8119c94006915387ff831dee5f4a2c1bbf7b86bffebfb2419`). No live telemetry claims are made.

```bash
pnpm run osdk:compile:check world-twin-forecast
pnpm run osdk:compile:check arbitrage-trade
node --test test/world-twin-forecast-ontology.test.mts test/arbitrage-trade-ontology.test.mts test/ontology-value-chain-sql.test.mts
```
