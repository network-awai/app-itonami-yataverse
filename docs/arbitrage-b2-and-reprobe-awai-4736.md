# AWAI-4719 Backblaze B2 Persistence Receipt & 2026-12-28 Strategy Re-Probe (AWAI-4736)

Bot item 1645, Linear `AWAI-4736`, parent `AWAI-4565`, related `AWAI-4719` / `AWAI-4611` / `AWAI-4610` / `AWAI-4604` / `AWAI-4584` / `JUN-1876` / `AWAI-4546`.

Machine-readable evidence: [evidence/20261228-awai-4736-b2-and-reprobe.json](evidence/20261228-awai-4736-b2-and-reprobe.json) (SHA-256 `03946210a244a90c782ec9dfde56ac8cd47d3347f3790c1fbf217d5489824ffa`).
Reproducer (live): `node scripts/reprobe-arbitrage-strategies-20261228.mts`.
Offline deterministic replay: `node scripts/reprobe-arbitrage-strategies-20261228.mts --replay docs/evidence/20261228-awai-4736-b2-and-reprobe.json`.

## Guardrails Preserved

Every path stays strictly read-only, proposal-only, fail-closed, and secret-free (`ADR-0093`):

- `executionEnabled=false`, `execution='none'`, `requiresOwner=true`, `killSwitch='engaged'`, `activationRequests=0`
- `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`
- `b2BackedOnly=true`, `r2Used=false`, `piiExcluded=true`, `fullTextBytesHeld=0`, `secretsLogged=false`, `antiBotBypassed=false`
- Zero live trades, zero public feeds/notifications/emails, zero port `8788` or `*.gftd.*` touch
- Zero edits to historical immutable evidence (`docs/evidence/20261220-*`, `docs/evidence/20261221-*`, `docs/evidence/20261227-awai-4719-arbitrage-feedback-twin.json`)
- Zero edits to `ontology/arbitrage-trade/*`, `ontology/world-twin-forecast/*`, or Earth Map / GlobeView files (`web/`, `worker/`)
- Zero `.sh` and zero `.mjs` scripts (typed `.mts` only)

## Part A: Verified Backblaze B2 PUT + HEAD + GET Receipt (`AWAI-4719` CAR)

`materializeArbitrageWorldTwinCar()` in `scripts/ingest-arbitrage-world-twin-forecast.mts` reproduced the exact `AWAI-4719` `world-twin-forecast` CAR byte-for-byte before upload. Using owned Backblaze B2 SigV4 credentials loaded from `~/.config/yataverse/gateway-key.json` (`kagitaba status` confirmed title `"yataverse B2 gateway key"` present; zero secret values logged or embedded), `uploadWorldTwinCarToB2()` performed PUT, HEAD, and GET read-back and re-verified SHA-256 and `verifyOntologySnapshot()`.

| Field | Value |
|---|---|
| `storageBackend` / `worldTwinStorageBackend` | `b2` / `backblaze-b2` |
| `b2BackedOnly` / `r2Used` / `piiExcluded` / `fullTextBytesHeld` | `true` / `false` / `true` / `0` |
| `endpointHost` / `region` | `s3.us-west-004.backblazeb2.com` / `us-west-004` |
| `bucketAlias` | `yataverse-blocks` |
| `prefixAlias` | `ipld/world-twin-forecast/awai-4719/` |
| `objectKey` | `ipld/world-twin-forecast/awai-4719/bafyreiaymfh3j76tnxdzdkx55f6ux7hypmhhp6bw5hlmfxdbqg7hdgp6tm.car` |
| `basisCid` | `bafyreiaymfh3j76tnxdzdkx55f6ux7hypmhhp6bw5hlmfxdbqg7hdgp6tm` |
| `carSha256` / `readbackSha256` | `d32f7aa846f3acfc0456c15e2841a7de208677ccbe5161b2ac6bd0993d0e8b9e` |
| `byteLength` / `headContentLength` / `readbackByteLength` | `157941` |
| `putStatus` / `headStatus` / `getStatus` | `200` / `200` / `200` |
| `readbackMatchesExpected` / `readbackCarVerified` | `true` / `true` |
| `etag` | `29c02d419ccf696f196a9e8e0fd01962` |
| `verifiedAt` | `2026-12-27T21:48:03.789Z` |
| `credentialSource` | `~/.config/yataverse/gateway-key.json` |
| `diagnostic` | `null` |

## Part B: 2026-12-28 Public HTTPS Re-Probe & Before/After Comparison

Captured at `2026-12-27T21:48:09.604Z` (`2026-12-28T07:48:09+10:00` local). All 43 probe URLs passed `validatePublicHttpsUrl()` (HTTPS-only, SSRF/loopback/private/CGNAT/metadata/`*.gftd.*` blocked) before fetch and after redirects: **38 `ok`**, **2 `inconclusive`**, **3 `blocked`**. Full per-endpoint records live in `docs/evidence/20261228-awai-4736-b2-and-reprobe.json` (`canonicalProbeDigest`: `sha256:677440e4c9d41136c23e725cad5e3c3f5b2cbfc3de7bdd4b2332e9dbfaf42d49`).

### Key Endpoint Deltas vs `AWAI-4611` (2026-12-21)

| Gap in `AWAI-4611` | `AWAI-4611` Status | `AWAI-4736` Status (2026-12-28) |
|---|---|---|
| Deribit funding | `fetch-failed` (`api.deribit.com`) | **`ok`** via `www.deribit.com/api/v2/public/{ticker,get_instrument,get_funding_rate_value,get_funding_rate_history}` (24h history count `24`, `funding8h=0.00008668`, maker `1.5 bps` / taker `3.5 bps`) |
| DEX aggregator | `1inch` HTTP `401` | **`ok`** via keyless `api.paraswap.io/prices`, `aggregator-api.kyberswap.com`, `api.geckoterminal.com` (Uniswap v3 WETH/USDC `0.05%` = `5 bps` fee tier), and `ethereum-rpc.publicnode.com` (`eth_gasPrice`) |
| Kraken spot/futures fees | `200-scrape-inconclusive` (`/features/fee-schedule`) | **`ok`** via `www.kraken.com/pro/fees` (10 tiers parsed; Tier 1 Spot maker `40 bps` / taker `80 bps`, Futures maker `2 bps` / taker `5 bps`). `AssetPairs?info=fees` still returns empty arrays (`inconclusive`). |
| Coinbase pricing/maker fees | HTTP `403` (`www.coinbase.com/pricing`) | **`blocked`** honestly: `www.coinbase.com/pricing` (`403`) and `help.coinbase.com/.../advanced-trade-fees` (`403`) hit anti-bot challenge (**not bypassed**); `docs.cdp.coinbase.com/advanced-trade/docs/fees.md` (`200`, `inconclusive`) confirms authenticated `GET /fees` is required. |
| Aave v3 borrow APY | `null` (DefiLlama supply only) | **`ok`** via keyless Aave v3 Ethereum RPC `eth_call` (`getReserveData` on `0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2`) for USDC/USDT/WETH supply + variable borrow APY. `yields.llama.fi/poolsBorrow` returned HTTP `402` Pro-only (`blocked`). |
| Compute like-for-like pricing | `deepseek/deepseek-chat` only | **`ok`** via `openrouter.ai/api/v1/models` structured pricing for exact like-for-like `qwen/qwen4-35b-a3b` (`$0.02` in / `$0.15` out per 1M tokens, `1,048,576` ctx); `api.murakumo.cloud/v1/models` still returns `price: null` (`9510 ms`). |

### Per-Strategy Availability & Screening (Before vs After)

- Availability (`listArbitrageStrategies`): **`1 observed / 0 partial / 7 unobserved`** (`AWAI-4611`) -> **`2 observed / 6 partial / 0 unobserved`** (`AWAI-4736`).
- Strict net-positive strategies: **`0 / 8`** (`[]`) -> **`0 / 8`** (`[]`).
- Proposal net-positive strategies: **`0 / 8`** (`[]`) -> **`0 / 8`** (`[]`).

| Strategy | Availability (After) | Gross Edge | Known / Partial Friction | Strict Net | Proposal Net | Verdict |
|---|---|---:|---:|---:|---:|---|
| `cex-spot-taker` | `observed` (`1973` episodes, `3` clear `140 bps`) | `0.743212 bps` (mid gap `0.75432 bps`) | `140 bps` (AWAI-4604 baseline; Kraken Tier 1 taker `80 bps` observed, Coinbase `403`) | `-139.256788 bps` | `-139.256788 bps` | `fail-hurdle` |
| `triangular-spot` | `observed` (`1` episode, `0` clear `240 bps`) | `2.90318 bps` (`USD->ETH->BTC->USD`; reverse `-3.298439 bps`) | `240 bps` (Kraken Pro Tier 1 `3 x 80 bps` taker; maker `120 bps`; top-of-book covers $1k all legs: `false`) | `-237.09682 bps` | `-237.09682 bps` | `fail-hurdle` |
| `cex-spot-maker-inventory` | `partial` | `0.743212 bps` | `null` (Kraken maker `40 bps` observed; Coinbase maker `403`) | `null` | `null` | `unknown` |
| `cex-dex-spot` | `partial` | `2.666877 bps` (ParaSwap `1582.691972` vs Kraken ETH ask `1582.27`) | `null` (partial: Kraken `80 bps` + gas `0.208 bps` = `80.208 bps`; withdrawal/bridge null) | `null` | `-77.541123 bps` | `unknown` |
| `funding-rate-basis` | `partial` | `0.125 bps/hr` (Hyperliquid BTC) | `4.5 bps` (HL taker; Deribit `1.5/3.5`, Kraken Futures `2/5`, borrow/margin null) | `null` | `null` | `unknown` |
| `lending-rate-spread` | `partial` | `0.395479 pp` (Aave USDC vs USDT supply) | `null` (USDC supply `3.572207%` minus USDT borrow `4.406854%` = `-0.834647 pp`; Spark USDT `4.25%` minus Aave USDT borrow = `-0.156854 pp`) | `null` | `null` | `unknown` |
| `fx-regional-spread` | `partial` | `12.6569 bps` (vs bitbank bid; bitFlyer `10.7502`, GMO `1.8516`, Coinbase JPY `-4.4509`) | `null` (USD/JPY `161.95` Frankfurter / `161.954184` ECB; wire/FX/JPY withdrawal null) | `null` | `null` | `unknown` |
| `compute-inference-arbitrage` | `partial` | `null` | `null` (Murakumo `qwen4-35b-a3b` ready, `price: null`; local unit cost null) | `null` | `null` | `unknown` |

### Deterministic Ontology SQL Evaluations (All 12 Functions Twice-Verified)

- **`arbitrage-trade` snapshot**: `arbitrage-trade-awai4736-reprobe-20261228`, `basisCid`: `bafyreievz5fzdngshvgbcn4r7p2jxcrgqe4pehdguai3gdldqjnspylwpu`, `carSha256`: `766cb994b72475244bf8d713ca63599ee7e9a6b7b783c1e6d3ef0f4df4f13937` (`163176` bytes).
  - `listArbitrageStrategies`, `evaluatePaperStrategyViability`, `compareArbitrageStrategies`: all `deterministicTwice: true`, `paperHypothesisScore: null` on all 8 strategies (no governed `paperCostScore`).
  - `forecastPaperPnl`: strict null baseline -> `null`; `$1,000` proposal -> `-$13.925679`; `$10,000` proposal -> `-$139.256788`.
  - `evaluateArbitrageFeedback` (strict, `asOf = observedAt = 2026-12-27T21:48:09.604Z`): all 9 rows `fresh` and `hold`, `maxStartsProposal: 0`, `executionEnabled: false`, `requiresOwner: true`.
  - `evaluateArbitrageFeedback` (`PROPOSAL_ONLY_CONTROLLER_PROBE`): `sig-awai4736-btc` (`+0.01`), `cex-spot-taker` (`+0.0011`), and `triangular-spot` (`+0.0013`) return `propose-adjust` with `maxStartsProposal: 0`; all 6 `partial` strategies remain `hold` / `unmeasured`.
  - `computeArbitrageToWellbecomingPreview` (strict): all 3 TradeDesigns return `previewStatus: "owner-decision"`, `ownerReason: "missing-q1-q2-and-realized-net-profit"`, allocations `null`, `liveRail: false`, `executionEnabled: false`.
- **`world-twin-forecast` snapshot**: `world-twin-arbitrage-awai4736-b2-reprobe`, `basisCid`: `bafyreicgcsko4lau3eoi6da6zguxm5ne3udpck6krco37pijvst6f3fg6u`, `carSha256`: `ee3980d90e9cef8a3b29407522def63ece0a3d5ebf34b409fe97a656cf0662d2` (`176672` bytes).
  - `VALIDATE_ONLY` store count after validation: `0` (`4` snapshots, `13` frozen forecasts, `10` preserved historical outcomes, `1` feedback proposal).
  - Historical snapshots `snap-arb-real-4584`, `snap-arb-real-4604`, `snap-arb-real-4611` are marked `backblaze-b2` (backed by the Part A verified B2 receipt of the AWAI-4719 CAR); `snap-arb-real-4736` stays honestly `local-fixture`.
  - Two new frozen open forecasts appended (`fc-arb-ro-12`, `fc-arb-ro-13`); all 10 historical `AWAI-4719` outcomes preserved verbatim (`scoredCount: 9`, `hitCount: 4`, `missCount: 5`, `cannotTellCount: 1`, `openCount: 3`, `brierScore: 0.199227`, `recommendedAction: "propose-premise-audit:misses-exceed-hits"`).
  - Validated `propose-negative-feedback` (`scope: codex:AWAI-4736`): `snapshotDigest` `sha256:f757832e47b337a4521774c242518bf32869b13f0a0c68b14d770119ee6f3a46`, `inputsDigest` `sha256:eb455359bb4b9f04a2367bb647f6998415a2b8d0e1917d523a10c5bb0749cbae`.

## Remaining Honest Blockers for `AWAI-4565`

1. Coinbase public pricing and Advanced Trade fee help pages return HTTP `403` anti-bot challenges (not bypassed); Coinbase maker/taker fees remain `null`.
2. Transfer, rebalance, withdrawal, bridge, and network-fee receipts remain absent for spot, CEX-DEX, and funding strategies.
3. Borrow/margin financing costs and multi-week funding stability series remain absent for `funding-rate-basis`.
4. Multi-tx lifecycle gas, withdrawal/bridge, and utilization-tail receipts remain absent for `lending-rate-spread`.
5. FX wire/conversion, JPY withdrawal fees, and onboarding/compliance costs remain absent for `fx-regional-spread`.
6. Murakumo local electricity, hardware amortization, and quality/latency equivalence receipts remain absent for `compute-inference-arbitrage`.
7. ADR 0057 `Q1`/`Q2`/`Q3`–`Q9`, ADR 0021 `S3`, and realized net profit receipts remain missing; wellbecoming allocations stay `null` / `owner-decision`.
8. `snap-arb-real-4736` itself remains `local-fixture` (only the `AWAI-4719` CAR was uploaded to Backblaze B2 in Part A).
