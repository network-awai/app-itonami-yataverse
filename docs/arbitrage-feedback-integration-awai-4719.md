# Arbitrage Cybernetics Feedback, AWAI-4546 Wellbecoming Preview, and Real-Observation World-Twin Proof (AWAI-4719)

Bot item 1639, Linear `AWAI-4719`, parent `AWAI-4565`, related `AWAI-4699` / `JUN-1876` / `AWAI-4546` / `AWAI-4584` / `AWAI-4604` / `AWAI-4611`.

Machine-readable evidence: [evidence/20261227-awai-4719-arbitrage-feedback-twin.json](evidence/20261227-awai-4719-arbitrage-feedback-twin.json).
Reproducer: `scripts/ingest-arbitrage-world-twin-forecast.mts` (typed `.mts`; zero `.sh` / zero `.mjs`).

## Guardrails Preserved

Every path stays strictly read-only, proposal-only, and fail-closed:

- `executionEnabled=false`, `execution='none'`, `requiresOwner=true`, `killSwitch='engaged'`, `ActivationRequest=0`
- `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `liveRail=false`
- `fullTextBytesHeld=0`, `piiExcluded=true`, `r2Used=false`, zero secrets/PII (`ADR-0093`)
- Zero schema mutations to `ontology/arbitrage-trade/ontology.mts` (17 ObjectTypes, 28 directed links, 18 `VALIDATE_ONLY` Actions) or `ontology/world-twin-forecast/*` (4 ObjectTypes, 4 directed links, 4 create-only `VALIDATE_ONLY` Actions)
- Zero edits to existing immutable evidence JSON files (`docs/evidence/20261220-*.json`, `docs/evidence/20261221-awai-*.json`)
- Zero live trades, zero public feeds/notifications/emails, zero port `8788` or `*.gftd.*` touch

## 1. `arbitrage-trade` Integration (No Schema Drift)

Canonical policy constants were appended to `ontology/arbitrage-trade/policy.mts` (with `ontology/arbitrage-trade/PROVENANCE.json` `files["policy.mts"]` updated to `c59eb1f950e9b70965d8f7d7a73b34d8a111a471b33ccdc4be1464c5825d4d94`, while `ontology.mts` remained unchanged at `1a6c72dac2118c14e29e2a21ff1c6ff695925aa1fc7f34f3c9e31636e754a8f4`).

Two read-only Ontology SQL functions and matching deterministic TypeScript evaluators were added to `src/arbitrage-trade-ontology.mts`:

1. **`evaluateArbitrageFeedback`** (`awai.cybernetics-feedback.v1` / `codex:JUN-1876` / `2026-12-27.1`)
   - Evaluates `ArbitrageStrategy` and `ArbitrageSignal` rows without exposing `execution`, `executionEnabled`, `requiresOwner`, `proposalOnly`, `grantsAuthority`, or `dataEqualsAuthority`.
   - Preserves missing `target`, `measured`, `delaySteps`, and `loopGain` as `'unmeasured'` (never zero-filled).
   - Holds on stale (`> 1800s`), future (`< 0s`), or unmeasured timestamps (no wall-clock `CURRENT_TIMESTAMP()`).
   - Enforces `JUN-1250` stability (`delaySteps * loopGain < 1.0`, non-balancing/non-positive gain -> `'unstable-sign'`), Ashby requisite variety (`controllerActions >= disturbanceClasses`), Wiener deadband/damping/max-step clamping, `AWAI-4546` G2/G3/G8 + `ADR-0022` boundaries, and `ADR-0093` secret-pattern rejection without echoing matched secret text.
   - Emits `maxStartsProposal: 0`, `preserveFourTrees: true`, and canonical `sha256:` `inputsDigestSha256` (SQL wrapper) / `inputsDigest` (pure TS evaluator).
   - **Strict run (`asOf=2026-12-27T00:00:00.000Z`, `observedAt=2026-12-21T11:11:39.000Z`, unmeasured controller params)**: all 9 rows (8 strategies + 1 BTC signal) return `decision: "hold"`, `held: true`, `freshnessStatus: "stale"`, `proposedDelta: 0`, `maxStartsProposal: 0`, `executionEnabled: false`, `requiresOwner: true`.
   - **Proposal-only controller probe (`PROPOSAL_ONLY_CONTROLLER_PROBE`, `asOf=2026-12-21T11:15:00.000Z`, `target=0.01`, `delaySteps=1`, `loopGain=0.25`, `controllerActions=2`, `disturbanceClasses=1`)**: `cex-spot-taker` (`measured=0.001521...`) returns `decision: "propose-adjust"`, `proposedDelta: 0.0011`, `stabilityProduct: 0.25`, `maxStartsProposal: 0`; `sig-awai4719-btc` clamps to `proposedDelta: 0.01`; all 7 unobserved strategies remain `hold` with `measuredState: "unmeasured"`.

2. **`computeArbitrageToWellbecomingPreview`** (`awai-arb.wellbecoming-preview.v1` / `awai.wellbecoming-network-effect.osdk.v1`)
   - Connects `TradeDesign` net edge to ADR 0033 `runningCost` / `reliefPool` under `AWAI-4546` and `ADR-0022` guardrails (no referral bounty, no monetized endorsement, no population ranking, no wellbecoming reward coupling, no lock-in exit penalty, `homophilyDiscount >= 0.50`, `monitorCost < 0.20`).
   - **Strict run (no Q1/Q2/realized net profit)**: all 3 trade designs (`design-awai4719-strict`, `design-awai4719-proposal1000`, `design-awai4719-proposal10000`) return `previewStatus: "owner-decision"`, `ownerReason: "missing-q1-q2-and-realized-net-profit"`, `runningCostAllocationUsd: null`, `reliefPoolAllocationUsd: null`, `ownerDecisionRequired: true`, `executionEnabled: false`, `liveRail: false`, `requiresOwner: true`.

## 2. Non-Fixture Real-Observation `world-twin-forecast` Proof

Host path check: `~/github/workspaces/awai-arb/price-observation` is absent on this host (`ENOENT`), and `~/Library/LaunchAgents/network.awai.arb-observe.plist.retired-JUN-1525` confirms the LaunchAgent is unloaded/retired. `scripts/ingest-arbitrage-world-twin-forecast.mts` supports `--data-dir` JSONL ingestion when present and cleanly falls back to the three immutable real-observation repo evidence JSON files (`isFixture: false`, `originKind: "real-observed-repo-evidence"`):

- `snap-arb-real-4584` (`docs/evidence/20261221-awai-4584-real-observations.json`, `rowCount: 17365`, `sha256:9ca672886afd46c0e88ac57a371b470d17ffaec65c53edbd31675a3a4c594878`)
- `snap-arb-real-4604` (`docs/evidence/20261221-awai-4604-us-taker-paper-estimate.json`, `rowCount: 17385`, `sha256:5c96698d08de00cfa408ab655ebcd68f01f88dc1ab030e628a69ddae0aa62a75`)
- `snap-arb-real-4611` (`docs/evidence/20261221-awai-4611-strategy-paper-comparison.json`, `rowCount: 153`, `sha256:dcd34d10702fe6cefedf70df4b5c1bc25628bc38fa5f868eb2886e0a0d84d239`)

Storage honesty: all snapshots use schema enum `storageBackend: "local-fixture"` strictly because no Backblaze B2 upload or verified receipt occurred (`b2Uploaded: false`, `b2ReceiptPresent: false`).

### Snapshot & Rolling-Origin Metrics

- `world-twin-forecast` snapshot ID: `world-twin-arbitrage-awai4719-real-observations`
- Basis CID: `bafyreiaymfh3j76tnxdzdkx55f6ux7hypmhhp6bw5hlmfxdbqg7hdgp6tm`
- CAR SHA-256: `d32f7aa846f3acfc0456c15e2841a7de208677ccbe5161b2ac6bd0993d0e8b9e` (`157941` bytes)
- `arbitrage-trade` evaluation snapshot ID: `arbitrage-trade-awai4719-feedback-preview`
- Basis CID: `bafyreidjg6hkzfs2qbwuppvpe6hfhmsj4ocmqu5qczdnwq3elkmmqrhcse` (`160291` bytes)
- `VALIDATE_ONLY` store count after validation: `0` (`3` snapshots, `11` forecasts, `10` outcomes, `1` feedback proposal)
- Scorer: `observer:arbitrage-real-ingest` on all 10 outcome records, `seedReplaced: false`
- Accuracy & Brier (`computeForecastAccuracyAndBrier`, `domain: "market"`):
  - `frozenCount: 11`, `scoredCount: 9`, `hitCount: 4`, `missCount: 5`, `cannotTellCount: 1`, `openCount: 1`
  - `observerScoredCount: 9`, `personScoredCount: 0`
  - `hitRate: 0.444444`, `brierScore: 0.199227`, `meanProbabilityBias: 0.027011`, `meanError: 0.027011`
  - `recommendedAction: "propose-premise-audit:misses-exceed-hits"` (proposal-only, `grantsAuthority: false`, `executionEnabled: false`, `requiresOwner: true`)
- 5-band calibration (`computeCalibrationBands`):

| Band | Count | Hit | Miss | Mean Predicted | Realized Rate | Bias |
|---|---:|---:|---:|---:|---:|---:|
| `0-20` | 2 | 0 | 2 | 0.02575 | 0 | 0.02575 |
| `20-40` | 2 | 1 | 1 | 0.24575 | 0.5 | -0.25425 |
| `40-60` | 2 | 1 | 1 | 0.54315 | 0.5 | 0.04315 |
| `60-80` | 1 | 0 | 1 | 0.7981 | 0 | 0.7981 |
| `80-100` | 2 | 2 | 0 | 0.90785 | 1 | -0.09215 |

- Validated `propose-negative-feedback` digests:
  - `snapshotDigest`: `sha256:76c27418190418547eef0e013aeebc84022b6d1c8cd78d5709e891278196556f`
  - `inputsDigest`: `sha256:140cb96b58d7aab7e4493ff47f6331ea4aa7a190202a5f2422ee1d38266322db`

## 3. Determinism & Verification

- Two independent CLI runs of `scripts/ingest-arbitrage-world-twin-forecast.mts` produced byte-identical `docs/evidence/20261227-awai-4719-arbitrage-feedback-twin.json` (SHA-256 `2382f0e8ef72141cc009e4c7970e3e68e49fc3ffead7b2c4a3f591d2e1039659`) and `deterministicTwice: true` across all 8 SQL evaluations.
- Focused tests: `test/arbitrage-trade-ontology.test.mts`, `test/world-twin-forecast-ontology.test.mts`, `test/osdk/registry.test.mts`.
- OSDK compile checks: `pnpm run osdk:compile:check arbitrage-trade` and `pnpm run osdk:compile:check world-twin-forecast`.

## 4. Remaining Gaps

1. Live host tick directory `~/github/workspaces/awai-arb/price-observation` is missing and `network.awai.arb-observe` is unloaded/retired (`.retired-JUN-1525`); observations stop at `2026-12-21T11:11:39Z`, so `fc-arb-ro-11` remains `open` and live cybernetics checks correctly return `stale` / `hold`.
2. `storageBackend` remains `local-fixture` because no Backblaze B2 upload/receipt was produced.
3. ADR 0057 / `AWAI-4565` governed parameters `Q1` (donation floor), `Q2` (allocation ratio), `Q3`–`Q9`, ADR 0021 `S3`, and real net profit receipts remain missing; `computeArbitrageToWellbecomingPreview` therefore keeps allocations `null` and routes to `owner-decision`.
4. Seven of eight arbitrage strategies remain `unobserved` with `null` counts/costs/scores, and `cex-spot-maker-inventory` yields honest `cannot-tell` (`obs-arb-ro-10`) because Kraken/Coinbase maker fee schedules were inconclusive/403.
5. `world-twin-forecast` schema does not yet define a separate enum value for `local-repo-evidence` distinct from `local-fixture` (left unchanged here to avoid breaking schema compatibility).
